"""Probe: can yolov8n-pose see the bench women where yolov8n (box) gives zero?
Also confirms yolov8n box detections at conf 0.05 in the bench rect.
Frames are the fixed4 rendered frames (2560x1440) for f00052/f00060/f00023.
Bench rect (from DEEP_ANALYSIS): x=1500-2350, y=280-780 (bench area).
"""
import sys, json
sys.path.insert(0, "/home/hatch/workspace/all-rack")
from ultralytics import YOLO
import cv2

BASE = "/home/hatch/workspace/all-rack/outputs/2dbox-27p25-35m-fixed4/frames"
FRAMES = ["f00052.jpg", "f00060.jpg", "f00023.jpg", "f00000.jpg"]
# bench rect where the two women sit (incline bench, centre-right)
BENCH = (1500, 280, 2350, 780)

print("loading yolov8n (box)...", flush=True)
box = YOLO("/home/hatch/workspace/all-rack/weights/yolov8n.pt")
print("loading yolov8n-pose (will download if missing)...", flush=True)
try:
    pose = YOLO("yolov8n-pose.pt")
except Exception as e:
    print("POSE LOAD FAILED:", e, flush=True)
    pose = None

for fn in FRAMES:
    p = f"{BASE}/{fn}"
    img = cv2.imread(p)
    h, w = img.shape[:2]
    print(f"\n=== {fn} ({w}x{h}) ===", flush=True)
    # box detector at conf 0.05
    r = box.predict(img, conf=0.05, imgsz=960, verbose=False)[0]
    persons = []
    for b in r.boxes:
        if r.names[int(b.cls.item())] != "person":
            continue
        x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
        persons.append((round(float(b.conf.item()), 3), (round(x0), round(y0), round(x1), round(y1))))
    print(f"box yolov8n @0.05: {len(persons)} persons")
    for c, bb in sorted(persons, key=lambda x: -x[0]):
        inbench = BENCH[0] <= (bb[0]+bb[2])/2 <= BENCH[2] and BENCH[1] <= (bb[1]+bb[3])/2 <= BENCH[3]
        print(f"  conf={c} box={bb} in_bench_rect={inbench}")
    # pose detector
    if pose is not None:
        rp = pose.predict(img, conf=0.25, imgsz=960, verbose=False)[0]
        print(f"pose yolov8n-pose @0.25: {len(rp.boxes)} persons")
        for i, b in enumerate(rp.boxes):
            x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
            cx, cy = (x0+x1)/2, (y0+y1)/2
            inbench = BENCH[0] <= cx <= BENCH[2] and BENCH[1] <= cy <= BENCH[3]
            kpts = rp.keypoints[i].xy[0].tolist() if rp.keypoints is not None else []
            nvis = sum(1 for kx, ky in kpts if kx > 0 or ky > 0)
            print(f"  conf={float(b.conf.item()):.3f} box=({round(x0)},{round(y0)},{round(x1)},{round(y1)}) in_bench_rect={inbench} keypoints_visible={nvis}/17")
