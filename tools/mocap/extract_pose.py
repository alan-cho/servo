"""Extract per-frame body landmarks and camera motion from a serve video.

Usage (from a venv with mediapipe, opencv-python-headless, numpy):
  python -I tools/mocap/extract_pose.py VIDEO MODEL.task OUT.json [--start S] [--end S]

Output JSON:
  fps, width, height, frames: [{ t, image: [[x,y,vis]*33] | null, world: [[x,y,z]*33] | null,
                                 cam: [scale, dx, dy] }]
  image: normalised image coordinates (x right, y down). world: metres, hip-centred, MediaPipe axes
  (x right, y down, z towards the camera negative). cam: cumulative similarity transform mapping
  this frame's pixels to the first frame's pixels (estimated from the background, player masked),
  so the player's track can be made independent of camera pan and zoom.
"""
import argparse
import json

import cv2
import mediapipe as mp
import numpy as np


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("model")
    ap.add_argument("out")
    ap.add_argument("--start", type=float, default=0.0)
    ap.add_argument("--end", type=float, default=1e9)
    a = ap.parse_args()

    cap = cv2.VideoCapture(a.video)
    fps = cap.get(cv2.CAP_PROP_FPS)
    w, h = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

    opts = mp.tasks.vision.PoseLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=a.model),
        running_mode=mp.tasks.vision.RunningMode.VIDEO,
        num_poses=1,
        min_pose_detection_confidence=0.5,
        min_tracking_confidence=0.5,
    )
    landmarker = mp.tasks.vision.PoseLandmarker.create_from_options(opts)

    orb = cv2.ORB_create(1500)
    prev_gray, prev_kp, prev_des = None, None, None
    cum = np.eye(3)
    frames = []
    i = -1
    while True:
        ok, bgr = cap.read()
        if not ok:
            break
        i += 1
        t = i / fps
        if t < a.start:
            continue
        if t > a.end:
            break
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        res = landmarker.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb), int(t * 1000))
        image = world = None
        mask = np.full((h, w), 255, np.uint8)
        if res.pose_landmarks:
            lm = res.pose_landmarks[0]
            image = [[p.x, p.y, p.visibility] for p in lm]
            world = [[p.x, p.y, p.z] for p in res.pose_world_landmarks[0]]
            xs = [p.x * w for p in lm]
            ys = [p.y * h for p in lm]
            pad = 0.25 * (max(ys) - min(ys))
            # Mask the player (and their racket's reach) out of the background tracking.
            x0, x1 = int(max(min(xs) - 2 * pad, 0)), int(min(max(xs) + 2 * pad, w))
            y0, y1 = int(max(min(ys) - 2 * pad, 0)), int(min(max(ys) + pad, h))
            mask[y0:y1, x0:x1] = 0

        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        kp, des = orb.detectAndCompute(gray, mask)
        if prev_des is not None and des is not None and len(kp) > 20:
            matches = cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=True).match(des, prev_des)
            if len(matches) > 20:
                src = np.float32([kp[m.queryIdx].pt for m in matches])
                dst = np.float32([prev_kp[m.trainIdx].pt for m in matches])
                m, _ = cv2.estimateAffinePartial2D(src, dst, method=cv2.RANSAC, ransacReprojThreshold=2.0)
                if m is not None:
                    cum = cum @ np.vstack([m, [0, 0, 1]])
        prev_gray, prev_kp, prev_des = gray, kp, des
        scale = float(np.sqrt(abs(np.linalg.det(cum[:2, :2]))))
        frames.append({"t": t, "image": image, "world": world, "cam": [scale, float(cum[0, 2]), float(cum[1, 2])]})
        if i % 60 == 0:
            print(f"frame {i} t={t:.2f}s pose={'yes' if image else 'no'} cam={frames[-1]['cam']}", flush=True)

    with open(a.out, "w") as f:
        json.dump({"fps": fps, "width": w, "height": h, "frames": frames}, f)
    print(f"wrote {len(frames)} frames to {a.out}")


if __name__ == "__main__":
    main()
