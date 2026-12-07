"""Check: does v3 at conf 0.30 detect the bench women's dumbbells at t=27:39?
The segment-start take rule needs a v3 dumbbell (conf>=0.30) inside the
red-top woman's box (1896,323,1962,571) or the light-top woman's box
(1608,395,1732,626) at t=1659. Loads ONLY v3 (lightweight).
"""
import cv2
from ultralytics import YOLO

BASE = "/home/hatch/workspace/all-rack"
v3 = YOLO(f"{BASE}/weights/dumbbell-v3.onnx")
img = cv2.imread("/tmp/rawprobe/f1659.jpg")
# bench women boxes from the box-detector probe (conf 0.25, raw frame)
boxes = {
    "red-top (bench)": (1896, 323, 1962, 571),
    "light-top (bench)": (1608, 395, 1732, 626),
    "phone-man": (810, 365, 934, 731),
}
for conf in (0.50, 0.30, 0.25):
    r = v3.predict(img, conf=conf, imgsz=960, verbose=False)[0]
    print(f"\n=== v3 @ conf {conf} ===", flush=True)
    for b in r.boxes:
        if r.names[int(b.cls.item())] != "dumbbell":
            continue
        x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        inside = [name for name, (bx0, by0, bx1, by1) in boxes.items()
                  if bx0 <= cx <= bx1 and by0 <= cy <= by1]
        print(f"  conf={float(b.conf.item()):.3f} box=({round(x0)},{round(y0)},{round(x1)},{round(y1)}) "
              f"centre=({round(cx)},{round(cy)}) inside={inside or 'NONE'}")
