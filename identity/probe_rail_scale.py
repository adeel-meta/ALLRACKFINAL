"""One-frame diagnostic: does the unscaled rail (1680x1050 coords) undercount
slots on the native 2560x1440 Nov-24 video vs a rail scaled to 2560x1440?
Compares raw-rail vs scaled-rail occupied-slot counts on the same detections.
"""
import json, sys
from pathlib import Path
import cv2
import numpy as np
from ultralytics import YOLO

BASE = Path("/home/hatch/workspace/all-rack")
VIDEO = BASE / "test-clips/cam04-20261124-0902-1022.mkv"
RACK_MAIN = np.array([(1870, 380), (2100, 370), (1950, 1440), (1570, 1440)], dtype=np.int32)

cfg = json.loads((BASE / "kaggle-dataset/slots-test-webm.json").read_text())
slot_bounds = [(s["lo"], s["hi"]) for s in cfg["slots"]]
rail_start = np.array(cfg["rail_start"], dtype=np.float64)
rail_end = np.array(cfg["rail_end"], dtype=np.float64)
FS = cfg["frame_size"]  # [1680, 1050]

def project(cx, cy, start, end):
    p = np.array([cx, cy], dtype=np.float64)
    d = end - start
    return float(np.dot(p - start, d) / float(np.dot(d, d)))

def slot_of(t):
    for i, (lo, hi) in enumerate(slot_bounds):
        if lo <= t < hi:
            return i
    return None

def main():
    times = [float(a) for a in sys.argv[1:]] or [5.0, 30.0, 300.0]
    cap = cv2.VideoCapture(str(VIDEO))
    fps = cap.get(cv2.CAP_PROP_FPS)
    vw, vh = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    print(f"video {vw}x{vh} fps={fps:.2f} calib frame_size={FS}")
    sx, sy = vw / FS[0], vh / FS[1]
    rs = rail_start * [sx, sy]
    re_ = rail_end * [sx, sy]
    print(f"raw rail  start={rail_start} end={rail_end}")
    print(f"scaled rail start={rs} end={re_}")
    yolo = YOLO(str(BASE / "yolov8n.pt"))
    cctv = YOLO(str(BASE / "weights/cam04cctv-v1.onnx"))
    for t in times:
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(t * fps))
        ok, frame = cap.read()
        if not ok:
            print(f"t={t}: read failed"); continue
        # persons (for carried exclusion)
        res = yolo.track(frame, persist=True, conf=0.4, imgsz=960,
                         tracker=str(BASE / "identity/botsort_reid.yaml"), verbose=False)[0]
        pboxes = []
        for b in res.boxes:
            if res.names[int(b.cls.item())] != "person":
                continue
            x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
            pboxes.append((x0, y0, x1, y1))
        r1 = cctv.predict(frame, conf=0.25, imgsz=960, verbose=False)[0]
        n_db = 0; occ_raw, occ_scaled = set(), set()
        for b in r1.boxes:
            if r1.names[int(b.cls.item())] != "dumbbell":
                continue
            x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
            cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
            if cv2.pointPolygonTest(RACK_MAIN, (cx, cy), False) < 0:
                continue
            if any(bx0 <= cx <= bx1 and by0 <= cy <= by1 for bx0, by0, bx1, by1 in pboxes):
                continue
            n_db += 1
            s_raw = slot_of(project(cx, cy, rail_start, rail_end))
            s_sc = slot_of(project(cx, cy, rs, re_))
            if s_raw is not None: occ_raw.add(s_raw)
            if s_sc is not None: occ_scaled.add(s_sc)
        print(f"t={t:6.1f}s persons={len(pboxes)} rack_dumbbells={n_db} "
              f"occupied RAW rail={len(occ_raw)} {sorted(occ_raw)} | "
              f"SCALED rail={len(occ_scaled)} {sorted(occ_scaled)}")

if __name__ == "__main__":
    main()
