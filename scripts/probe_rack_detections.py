"""Probe: run cam04cctv-v1 on full-rack native frames and list dumbbell
detections (pipeline settings: conf 0.25, imgsz 960), plus alternates.
Used to design the 2-D slot-box calibration. Read-only."""
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from ultralytics import YOLO

BASE = Path("/home/hatch/workspace/all-rack")
RACK_MAIN = np.array([(1870, 380), (2100, 370), (1950, 1440), (1570, 1440)],
                     dtype=np.int32)
USER_RACK = np.array([[1967, 489], [2100, 370], [1941, 1369], [1613, 1364]],
                     dtype=np.int32)
RAIL_START = np.array([1740.0, 1420.0])
RAIL_END = np.array([2040.0, 490.0])


def project_td(cx, cy):
    dvec = RAIL_END - RAIL_START
    dlen = float(np.linalg.norm(dvec))
    unit = dvec / dlen
    perp = np.array([-unit[1], unit[0]])
    rel = np.array([cx, cy]) - RAIL_START
    return float(np.dot(rel, unit) / dlen), float(np.dot(rel, perp))


def probe(frame_path, model, conf=0.25, imgsz=960):
    img = cv2.imread(str(frame_path))
    res = model.predict(img, conf=conf, imgsz=imgsz, verbose=False)[0]
    out = []
    for b in res.boxes:
        if res.names[int(b.cls.item())] != "dumbbell":
            continue
        x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        t, d = project_td(cx, cy)
        out.append({
            "box": [round(x0, 1), round(y0, 1), round(x1, 1), round(y1, 1)],
            "centre": [round(cx, 1), round(cy, 1)],
            "w": round(x1 - x0, 1), "h": round(y1 - y0, 1),
            "conf": round(float(b.conf.item()), 3),
            "t": round(t, 4), "d": round(d, 1),
            "in_rack_main": bool(cv2.pointPolygonTest(
                RACK_MAIN, (cx, cy), False) >= 0),
            "in_user_rack": bool(cv2.pointPolygonTest(
                USER_RACK, (cx, cy), False) >= 0),
        })
    out.sort(key=lambda r: (r["t"], r["d"]))
    return out


def main():
    model = YOLO(str(BASE / "weights" / "cam04cctv-v1.onnx"))
    for name in ["frame-t60.png", "frame-t300.png", "frame-t615.png"]:
        for conf, imgsz in [(0.25, 960), (0.20, 960), (0.25, 1280)]:
            dets = probe(BASE / "outputs" / "2dbox" / name, model, conf, imgsz)
            in_main = [d for d in dets if d["in_rack_main"]]
            in_user = [d for d in dets if d["in_user_rack"]]
            print(f"== {name} conf={conf} imgsz={imgsz}: "
                  f"{len(dets)} dumbbells total, {len(in_main)} in RACK_MAIN, "
                  f"{len(in_user)} in user rack poly", flush=True)
            if conf == 0.25 and imgsz == 960:
                for d in in_main:
                    print("   ", d, flush=True)
    # save the pipeline-settings detections for the calibration step
    data = {}
    for name in ["frame-t60.png", "frame-t300.png", "frame-t615.png"]:
        data[name] = probe(BASE / "outputs" / "2dbox" / name, model, 0.25, 960)
    Path(BASE / "outputs" / "2dbox" / "probe-detections.json").write_text(
        json.dumps(data, indent=2))
    print("saved outputs/2dbox/probe-detections.json", flush=True)


if __name__ == "__main__":
    main()
