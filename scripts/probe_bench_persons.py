"""Probe yolov8n person detection on raw frames from the 27.25-35 min
segment, at very low conf, to see what confidence the sitting/reclined
bench women get (vs standing people, vs mural/mannequin false positives).

Usage: .venv/bin/python scripts/probe_bench_persons.py
"""
import cv2
import numpy as np
from pathlib import Path
from ultralytics import YOLO

BASE = Path(__file__).resolve().parent.parent
VIDEO = BASE / "test-clips" / "cam04-20261124-0902-1022.mkv"
MIRROR = np.array([(0, 252), (397, 252), (397, 662), (0, 662)], dtype=np.int32)

# bench zone (incline bench, centre-right) in native 2560x1440 coords
BENCH_ZONE = (1650, 380, 2150, 700)

def in_mirror(cx, cy):
    return cv2.pointPolygonTest(MIRROR, (float(cx), float(cy)), False) >= 0

def main():
    cap = cv2.VideoCapture(str(VIDEO))
    fps = cap.get(cv2.CAP_PROP_FPS)
    yolo = YOLO(str(BASE / "weights" / "yolov8n.pt"))
    # times to probe: bench-press window + neighbours
    for t in (1659.1, 1680.0, 1689.6, 1700.0, 1720.0, 1740.0, 1760.0):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(t * fps))
        ok, frame = cap.read()
        if not ok:
            print(f"t={t}: no frame")
            continue
        res = yolo.predict(frame, conf=0.05, imgsz=960, verbose=False)[0]
        dets = []
        for b in res.boxes:
            if res.names[int(b.cls.item())] != "person":
                continue
            conf = float(b.conf.item())
            x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
            cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
            w, h = x1 - x0, y1 - y0
            in_bench = (BENCH_ZONE[0] <= cx <= BENCH_ZONE[2]
                        and BENCH_ZONE[1] <= cy <= BENCH_ZONE[3])
            dets.append((conf, x0, y0, x1, y1, w / max(h, 1),
                         in_mirror(cx, cy), in_bench))
        dets.sort(reverse=True)
        print(f"\n=== t={t} ({t/60:.2f} min): {len(dets)} person dets @conf>=0.05 ===")
        for conf, x0, y0, x1, y1, ar, mir, bench in dets:
            print(f"  conf={conf:.2f} box=({x0:.0f},{y0:.0f},{x1:.0f},{y1:.0f}) "
                  f"w/h={ar:.2f} mirror={mir} bench_zone={bench}")

if __name__ == "__main__":
    main()
