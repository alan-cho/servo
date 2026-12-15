"""Track the tossed ball (optic yellow) above the player, from the toss to just after contact.

Usage:
  python -I tools/mocap/track_ball.py VIDEO POSE.json OUT.json --start S --end S

The search is limited to the region above the player's head (from POSE.json landmarks) and to
blobs near the previous detection, which rejects yellow items in the crowd. Output: a JSON list of
[t, x_px, y_px, area_px] per frame where the ball was found. scripts/fitServe.ts fits a parabola to
it to calibrate scale/time, and treats a sudden sideways jump as the moment of contact.
"""
import argparse
import json

import cv2
import numpy as np


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("pose")
    ap.add_argument("out")
    ap.add_argument("--start", type=float, required=True, help="video time just before the toss (s)")
    ap.add_argument("--end", type=float, required=True, help="video time just after contact (s)")
    a = ap.parse_args()

    pose = json.load(open(a.pose))
    fps, w, h = pose["fps"], pose["width"], pose["height"]
    by_frame = {round(f["t"] * fps): f for f in pose["frames"] if f["image"]}
    cap = cv2.VideoCapture(a.video)
    cap.set(cv2.CAP_PROP_POS_FRAMES, int(a.start * fps))
    prev, out = None, []
    fi = int(a.start * fps)
    while fi <= int(a.end * fps):
        ok, img = cap.read()
        if not ok:
            break
        mask = cv2.inRange(cv2.cvtColor(img, cv2.COLOR_BGR2HSV), (25, 90, 140), (45, 255, 255))
        f = by_frame.get(fi)
        if f:
            lm = np.array([[p[0] * w, p[1] * h] for p in f["image"]])
            head_y, cx = lm[0, 1], lm[[11, 12, 23, 24], 0].mean()
            roi = np.zeros_like(mask)
            roi[: int(head_y + 40), int(max(cx - 350, 0)) : int(min(cx + 350, w))] = 255
            mask &= roi
        n, _, stats, cent = cv2.connectedComponentsWithStats(mask)
        best = None
        for k in range(1, n):
            if 15 <= stats[k, cv2.CC_STAT_AREA] <= 600:
                d = 0.0 if prev is None else float(np.hypot(*(cent[k] - prev)))
                if (prev is None or d < 120) and (best is None or d < best[0]):
                    best = (d, cent[k], int(stats[k, cv2.CC_STAT_AREA]))
        if best:
            prev = best[1]
            out.append([fi / fps, float(best[1][0]), float(best[1][1]), best[2]])
        fi += 1
    json.dump(out, open(a.out, "w"))
    print(f"ball found in {len(out)} frames")


if __name__ == "__main__":
    main()
