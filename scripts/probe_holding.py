"""Probe: at t=27:39 (f1659) and t=27:15 (f1635), which person boxes contain a v3 dumbbell?
This validates the segment-start take rule's UNGATED 'holding' check for the red-top woman.
Uses the same models as the pipeline (yolov8n person + v3 dumbbell), raw video frames.
"""
import cv2
from ultralytics import YOLO

BASE = "/home/hatch/workspace/all-rack"
yolo = YOLO(f"{BASE}/weights/yolov8n.pt")
v3 = YOLO(f"{BASE}/weights/dumbbell-v3.onnx")

for tag, path in [("t=1635 (27:15, segment start)", "/tmp/rawprobe/f1635.jpg"),
                  ("t=1659 (27:39, bench press)", "/tmp/rawprobe/f1659.jpg"),
                  ("t=1689 (28:09, bench)", "/tmp/rawprobe/f1689.jpg")]:
    img = cv2.imread(path)
    print(f"\n=== {tag} ===", flush=True)
    res = yolo.track(img, persist=True, conf=0.25, imgsz=960,
                     tracker=f"{BASE}/identity/botsort_reid.yaml", verbose=False)[0]
    persons = []
    for b in res.boxes:
        if res.names[int(b.cls.item())] != "person":
            continue
        tid = b.id.item() if b.id is not None else None
        x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
        persons.append((tid, (round(x0), round(y0), round(x1), round(y1)), round(float(b.conf.item()), 3)))
    print(f"persons tracked: {len(persons)}")
    for tid, bb, c in persons:
        print(f"  id={tid} conf={c} box={bb}")
    r3 = v3.predict(img, conf=0.50, imgsz=960, verbose=False)[0]
    dbs = []
    for b in r3.boxes:
        if r3.names[int(b.cls.item())] != "dumbbell":
            continue
        x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
        dbs.append(((round(x0), round(y0), round(x1), round(y1)), round(float(b.conf.item()), 3)))
    print(f"v3 dumbbells @0.50: {len(dbs)}")
    for bb, c in dbs:
        cx, cy = (bb[0]+bb[2])/2, (bb[1]+bb[3])/2
        inside = [tid for tid, pbb, _ in persons if pbb[0] <= cx <= pbb[2] and pbb[1] <= cy <= pbb[3]]
        print(f"  conf={c} box={bb} centre=({round(cx)},{round(cy)}) inside_person_ids={inside}")
