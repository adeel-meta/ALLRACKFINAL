"""Probe detections on specific frames of the Nov-24 video.

For each target time, dump:
- person detections (yolov8n) at conf>=0.10 with their conf (so we can
  see what conf 0.4/0.3/0.25 would keep)
- cctv dumbbell detections near the B6/B7 region (x 1850-2010, y 540-660)
- v3 dumbbell detections (all) + which person box each centre falls in
- cctv barbell detections (all) + which person box each centre falls in

Usage: .venv/bin/python scripts/probe_frame.py [t1 t2 ...]  (seconds)
"""
import sys
from pathlib import Path

import cv2
import numpy as np
from ultralytics import YOLO

BASE = Path(__file__).resolve().parent.parent
VIDEO = BASE / "test-clips" / "cam04-20261124-0902-1022.mkv"

RACK_MAIN = np.array([(1870, 380), (2100, 370), (1950, 1440), (1570, 1440)],
                     dtype=np.int32)
RACK_CENTER = np.array([(850, 1110), (880, 670), (1280, 660), (1310, 1110)],
                       dtype=np.int32)
MIRROR = np.array([(0, 252), (397, 252), (397, 662), (0, 662)],
                  dtype=np.int32)


def in_rack(cx, cy):
    for poly in (RACK_MAIN, RACK_CENTER):
        if cv2.pointPolygonTest(poly, (float(cx), float(cy)), False) >= 0:
            return True
    return False


def in_mirror(cx, cy):
    return cv2.pointPolygonTest(MIRROR, (float(cx), float(cy)), False) >= 0


def main():
    times = [float(x) for x in sys.argv[1:]] or [1647.0, 1650.0, 1655.0]
    yolo = YOLO("yolov8n.pt")
    cctv = YOLO(str(BASE / "weights" / "cam04cctv-v1.onnx"))
    v3 = YOLO(str(BASE / "weights" / "dumbbell-v3.onnx"))
    cap = cv2.VideoCapture(str(VIDEO))
    fps = cap.get(cv2.CAP_PROP_FPS) or 28.58
    for t in times:
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(t * fps))
        ok, frame = cap.read()
        if not ok:
            print(f"t={t}: cannot read frame")
            continue
        print(f"\n===== t={t:.0f}s ({int(t//60)}:{int(t%60):02d}) =====")
        # persons at low conf so we can threshold afterwards
        rp = yolo.predict(frame, conf=0.10, imgsz=960, verbose=False)[0]
        persons = []
        for b in rp.boxes:
            if rp.names[int(b.cls.item())] != "person":
                continue
            x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
            conf = float(b.conf.item())
            cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
            mir = in_mirror(cx, cy)
            persons.append((conf, (x0, y0, x1, y1), mir))
        persons.sort(reverse=True)
        print(f"persons (conf>=0.10): {len(persons)}")
        for conf, (x0, y0, x1, y1), mir in persons:
            print(f"  conf={conf:.2f} box=({x0:.0f},{y0:.0f},{x1:.0f},{y1:.0f}) "
                  f"w={x1-x0:.0f} h={y1-y0:.0f} mirror={mir}")
        for th in (0.4, 0.3, 0.25):
            n = sum(1 for c, _, m in persons if c >= th and not m)
            print(f"  -> kept at conf>={th} (excl mirror): {n}")
        # cctv dumbbells near B6/B7
        r1 = cctv.predict(frame, conf=0.10, imgsz=960, verbose=False)[0]
        print("cctv dumbbells near B6/B7 region (x 1850-2010, y 540-660):")
        for b in r1.boxes:
            if r1.names[int(b.cls.item())] != "dumbbell":
                continue
            x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
            cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
            if 1850 <= cx <= 2010 and 540 <= cy <= 660:
                print(f"  conf={float(b.conf.item()):.2f} "
                      f"centre=({cx:.0f},{cy:.0f}) "
                      f"box=({x0:.0f},{y0:.0f},{x1:.0f},{y1:.0f})")
        # v3 dumbbells: which person box contains the centre?
        r3 = v3.predict(frame, conf=0.10, imgsz=960, verbose=False)[0]
        print("v3 dumbbells (conf>=0.10):")
        for b in r3.boxes:
            if r3.names[int(b.cls.item())] != "dumbbell":
                continue
            x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
            cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
            inside = []
            for ci, (conf, (bx0, by0, bx1, by1), mir) in enumerate(persons):
                if conf >= 0.4 and not mir and bx0 <= cx <= bx1 and by0 <= cy <= by1:
                    inside.append(f"person#{ci}(conf {conf:.2f})")
            print(f"  conf={float(b.conf.item()):.2f} "
                  f"centre=({cx:.0f},{cy:.0f}) "
                  f"box=({x0:.0f},{y0:.0f},{x1:.0f},{y1:.0f}) "
                  f"inside_person(conf>=0.4): {inside or '-'}")
        # cctv barbells
        print("cctv barbells (conf>=0.10):")
        for b in r1.boxes:
            if r1.names[int(b.cls.item())] != "barbell":
                continue
            x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
            cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
            inside = []
            for ci, (conf, (bx0, by0, bx1, by1), mir) in enumerate(persons):
                if conf >= 0.4 and not mir and bx0 <= cx <= bx1 and by0 <= cy <= by1:
                    inside.append(f"person#{ci}(conf {conf:.2f})")
            print(f"  conf={float(b.conf.item()):.2f} "
                  f"centre=({cx:.0f},{cy:.0f}) "
                  f"box=({x0:.0f},{y0:.0f},{x1:.0f},{y1:.0f}) "
                  f"in_rack={in_rack(cx, cy)} "
                  f"inside_person(conf>=0.4): {inside or '-'}")
    cap.release()


if __name__ == "__main__":
    main()
