"""Validate the v2 stitcher's torso-colour matching on raw frames.
Loads ONLY yolov8n (predict, no tracking/ReID) — lightweight.
For each person box at conf 0.25, computes the torso HSV hist
(same function as the v2 stitcher) and prints cross-frame
correlations: same person should be HIGH (>0.45), different
people LOW. Uses the raw video frames (no drawn boxes).
"""
import cv2
from ultralytics import YOLO

BASE = "/home/hatch/workspace/all-rack"

def torso_hist(frame, box):
    x0, y0, x1, y1 = [int(v) for v in box]
    w, h = x1 - x0, y1 - y0
    if w < 20 or h < 30:
        return None
    tx0 = max(0, x0 + int(w * 0.2))
    tx1 = min(frame.shape[1], x1 - int(w * 0.2))
    ty0 = max(0, y0 + int(h * 0.35))
    ty1 = min(frame.shape[0], y0 + int(h * 0.75))
    if tx1 - tx0 < 10 or ty1 - ty0 < 10:
        return None
    crop = frame[ty0:ty1, tx0:tx1]
    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    hist = cv2.calcHist([hsv], [0, 1], None, [16, 8], [0, 180, 0, 256])
    cv2.normalize(hist, hist, 1, 0, cv2.NORM_L2)
    return hist

yolo = YOLO(f"{BASE}/weights/yolov8n.pt")
frames = {}
for tag, path in [("1635", "/tmp/rawprobe/f1635.jpg"),
                  ("1659", "/tmp/rawprobe/f1659.jpg"),
                  ("1689", "/tmp/rawprobe/f1689.jpg")]:
    img = cv2.imread(path)
    res = yolo.predict(img, conf=0.25, imgsz=960, verbose=False)[0]
    persons = []
    for b in res.boxes:
        if res.names[int(b.cls.item())] != "person":
            continue
        x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
        box = (round(x0), round(y0), round(x1), round(y1))
        h = torso_hist(img, box)
        persons.append((box, round(float(b.conf.item()), 3), h))
    frames[tag] = persons
    print(f"\n=== t={tag} persons @0.25: {len(persons)} ===", flush=True)
    for box, c, h in persons:
        print(f"  conf={c} box={box} hist={'ok' if h is not None else 'NONE'}")

# Cross-frame correlations: label boxes by rough identity from position.
# 1635: merged bench box (1694,441,1892,646) = the two bench women.
# 1659/1689: bench boxes are the ones with x0>1500 and y0<650.
def bench_boxes(tag):
    return [(box, h) for box, c, h in frames[tag]
            if box[0] > 1500 and box[1] < 650 and h is not None]

print("\n=== cross-frame torso-hist correlations (bench area) ===")
for t1 in ("1635", "1659", "1689"):
    for t2 in ("1635", "1659", "1689"):
        if t1 >= t2:
            continue
        for b1, h1 in bench_boxes(t1):
            for b2, h2 in bench_boxes(t2):
                cc = cv2.compareHist(h1, h2, cv2.HISTCMP_CORREL)
                print(f"  {t1} {b1} vs {t2} {b2}: corr={cc:.3f} "
                      f"{'MATCH' if cc >= 0.45 else 'no'}")
# phone-man cross-frame (control: same person, same pose, should be high)
def phoneman(tag):
    for box, c, h in frames[tag]:
        if 750 < box[0] < 900 and h is not None:
            return box, h
    return None, None
print("\n=== phone-man control (same person, same pose) ===")
pm = {t: phoneman(t) for t in ("1635", "1659", "1689")}
for t1 in ("1635", "1659"):
    for t2 in ("1659", "1689"):
        if t1 >= t2:
            continue
        b1, h1 = pm[t1]
        b2, h2 = pm[t2]
        if h1 is not None and h2 is not None:
            cc = cv2.compareHist(h1, h2, cv2.HISTCMP_CORREL)
            print(f"  phone {t1} vs {t2}: corr={cc:.3f}")
# different-person control: phone-man vs a bench box
print("\n=== different-person control (phone-man vs bench) ===")
for t in ("1635", "1659", "1689"):
    b1, h1 = pm[t]
    if h1 is None:
        continue
    for b2, h2 in bench_boxes(t):
        cc = cv2.compareHist(h1, h2, cv2.HISTCMP_CORREL)
        print(f"  t={t} phone {b1} vs bench {b2}: corr={cc:.3f}")
