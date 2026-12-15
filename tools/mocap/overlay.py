"""Draw a rig motion (fitted reference or simulated serve) over the source video, side by side
at chosen moments, to check a fit or compare the sim against the real serve.

Usage:
  python -I tools/mocap/overlay.py VIDEO MOTION.json OUT.jpg "-0.9,-0.37,0,0.15,0.3"

MOTION.json: scripts/fitServe.ts output, or the same shape with `frames: [{t, joints}]` from the
sim (t relative to contact; joints as JOINT_COUNT×3 court coordinates). The `projection` block maps
court Z/Y to image x/y for a side-on camera.
"""
import json
import sys

import cv2
import numpy as np

# Bone list mirrors BONES in src/sim/rig.ts (joint indices).
BONES = [(0, 1), (1, 2), (2, 3), (2, 4), (4, 5), (5, 6), (6, 7), (2, 8), (8, 9), (9, 10), (0, 11), (11, 12),
         (12, 13), (13, 14), (0, 15), (15, 16), (16, 17), (17, 18), (4, 8), (11, 15), (7, 19), (19, 20)]
RIGHT = {4, 5, 6, 7, 11, 12, 13, 14, 19, 20}


def main() -> None:
    video, motion, out = sys.argv[1], sys.argv[2], sys.argv[3]
    times = [float(x) for x in sys.argv[4].split(",")]
    m = json.load(open(motion))
    pr, mpp, slow = m["projection"], m["metresPerPixel"], m["slowMotionFactor"]
    cap = cv2.VideoCapture(video)
    fps = cap.get(cv2.CAP_PROP_FPS)
    tiles = []
    for tr in times:
        f = min(m["frames"], key=lambda fr: abs(fr["t"] - tr))
        cap.set(cv2.CAP_PROP_POS_FRAMES, round((pr["contactVideoT"] + f["t"] * slow) * fps))
        ok, img = cap.read()
        if not ok:
            continue
        j = np.array(f["joints"]).reshape(-1, 3)
        pts = [(int(pr["hip0Px"] + (z - pr["startZ"]) / mpp), int(pr["groundPx"] - y / mpp)) for _, y, z in j]
        for a, b in BONES:
            cv2.line(img, pts[a], pts[b], (0, 220, 255) if a in RIGHT and b in RIGHT else (255, 120, 0), 5)
        for p in pts:
            cv2.circle(img, p, 7, (255, 255, 255), -1)
        cx, cy = pts[0]
        crop = cv2.resize(img[max(cy - 500, 0) : cy + 350, max(cx - 380, 0) : cx + 380], (420, 470))
        cv2.putText(crop, f"{f['t']:+.2f}s", (10, 34), 0, 1.1, (255, 255, 255), 3)
        tiles.append(crop)
    while len(tiles) % 6:
        tiles.append(np.zeros_like(tiles[0]))
    cv2.imwrite(out, np.vstack([np.hstack(tiles[i : i + 6]) for i in range(0, len(tiles), 6)]))


if __name__ == "__main__":
    main()
