"""Full-rack slot occupancy check on specific frames.

Runs cam04cctv-v1 on each target frame, assigns every dumbbell
detection (conf>=0.25, centre in RACK_MAIN, not held) to a 2-D slot
box (centre-in-box, nearest-centre tiebreak) and reports which of the
31 slots are occupied. Also reports any detection whose centre falls
in the excluded B7 box/centre, to show the B7->B6 cross-talk.

Usage: .venv/bin/python scripts/probe_slots.py [t1 t2 ...] (seconds)
"""
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from ultralytics import YOLO

BASE = Path(__file__).resolve().parent.parent
VIDEO = BASE / "test-clips" / "cam04-20261124-0902-1022.mkv"
SLOTS = json.loads((BASE / "slots-cam04-20261124-2dbox.json").read_text())

RACK_MAIN = np.array([(1870, 380), (2100, 370), (1950, 1440), (1570, 1440)],
                     dtype=np.int32)

slot_boxes = [(s["slot"], [float(v) for v in s["box"]],
               (float(s["centre"][0]), float(s["centre"][1])),
               s.get("label", str(s["slot"])))
              for s in SLOTS["slots"]]
excluded = [(e.get("label", "?"),
             (float(e["centre_t60"][0]), float(e["centre_t60"][1])))
            for e in SLOTS.get("excluded", []) if e.get("centre_t60")]


def slot_of_box(cx, cy):
    cands = []
    for si, (x0, y0, x1, y1), (ccx, ccy), _lab in slot_boxes:
        if x0 <= cx <= x1 and y0 <= cy <= y1:
            cands.append((((cx - ccx) ** 2 + (cy - ccy) ** 2), si))
    if not cands:
        return None
    cands.sort()
    return cands[0][1]


def main():
    times = [float(x) for x in sys.argv[1:]] or [1647.0, 1655.0]
    cctv = YOLO(str(BASE / "weights" / "cam04cctv-v1.onnx"))
    cap = cv2.VideoCapture(str(VIDEO))
    fps = cap.get(cv2.CAP_PROP_FPS) or 28.58
    for t in times:
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(t * fps))
        ok, frame = cap.read()
        if not ok:
            print(f"t={t}: cannot read")
            continue
        r1 = cctv.predict(frame, conf=0.25, imgsz=960, verbose=False)[0]
        occupied = {}
        b7_hits = []
        for b in r1.boxes:
            if r1.names[int(b.cls.item())] != "dumbbell":
                continue
            x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
            cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
            if cv2.pointPolygonTest(RACK_MAIN, (cx, cy), False) < 0:
                continue
            # B7 cross-talk check: distance to excluded centre
            for lab, (ex, ey) in excluded:
                d = ((cx - ex) ** 2 + (cy - ey) ** 2) ** 0.5
                if d < 15:
                    b7_hits.append((lab, round(float(b.conf.item()), 2),
                                    round(cx, 0), round(cy, 0), round(d, 1)))
            si = slot_of_box(cx, cy)
            if si is not None:
                occupied.setdefault(si, []).append(
                    (round(float(b.conf.item()), 2), round(cx, 0), round(cy, 0)))
        all_slots = {s["slot"] for s in SLOTS["slots"]}
        empty = sorted(all_slots - set(occupied.keys()))
        labels = {s["slot"]: s.get("label", str(s["slot"]))
                  for s in SLOTS["slots"]}
        print(f"\nt={t:.0f}s: occupied {len(occupied)}/31, "
              f"empty slots: {[(s, labels[s]) for s in empty] or 'NONE'}")
        print(f"  detections within 15px of excluded B7 centre: "
              f"{b7_hits or 'none'}")
        # per-slot: show slots with >1 detection (double detection)
        multi = {s: v for s, v in occupied.items() if len(v) > 1}
        if multi:
            print(f"  slots with >1 detection: "
                  f"{[(s, labels[s], v) for s, v in multi.items()]}")
    cap.release()


if __name__ == "__main__":
    main()
