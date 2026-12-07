"""Probe ReID embeddings: cosine similarity same-person (pose change) vs different people.
Uses the same encoder BoT-SORT uses (identity/yolo26n-reid.onnx).
Crops are xyxy boxes on the fixed4 rendered frames (2560x1440).
"""
import numpy as np
import cv2
from ultralytics.trackers.utils.reid import build_encoder

BASE = "/home/hatch/workspace/all-rack/outputs/2dbox-27p25-35m-fixed4/frames"
ENC = build_encoder(True, "/home/hatch/workspace/all-rack/identity/yolo26n-reid.onnx", device="cpu")

# (label, frame, xyxy)
CROPS = [
    ("A red-top f00023 bench-press", "f00023.jpg", (1855, 323, 1960, 578)),
    ("B red-top f00052 sitting", "f00052.jpg", (1850, 320, 1970, 580)),
    ("C light-top f00023 walking", "f00023.jpg", (1619, 392, 1740, 620)),
    ("D light-top f00052 sitting", "f00052.jpg", (1592, 404, 1706, 596)),
    ("E phone-man f00000", "f00000.jpg", (814, 361, 928, 702)),
    ("F phone-man f00151", "f00151.jpg", (815, 377, 944, 728)),
    ("G kneeling woman f00052", "f00052.jpg", (1393, 294, 1465, 472)),
    ("H standing woman f00000", "f00000.jpg", (1540, 265, 1616, 493)),
]

def xyxy_to_xywh(b):
    x0, y0, x1, y1 = b
    return np.array([(x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0], dtype=np.float32)

feats = {}
for label, fn, box in CROPS:
    img = cv2.imread(f"{BASE}/{fn}")
    det = xyxy_to_xywh(box)[None, :]
    out = ENC(img, det)
    f = out[0]
    if f is None:
        print(f"{label}: NO EMBEDDING", flush=True)
        continue
    f = np.asarray(f, dtype=np.float64).ravel()
    f = f / (np.linalg.norm(f) + 1e-12)
    feats[label] = f
    print(f"{label}: emb dim={f.shape[0]} norm=1.0", flush=True)

def cos(a, b):
    return float(np.dot(feats[a], feats[b]))

print("\n--- SAME PERSON, pose change ---")
for a, b in [("A red-top f00023 bench-press", "B red-top f00052 sitting"),
             ("C light-top f00023 walking", "D light-top f00052 sitting"),
             ("E phone-man f00000", "F phone-man f00151")]:
    print(f"cos({a[:12]} , {b[:12]}) = {cos(a, b):.3f}")

print("\n--- DIFFERENT PEOPLE ---")
pairs = [("A red-top f00023 bench-press", "C light-top f00023 walking"),
         ("A red-top f00023 bench-press", "E phone-man f00000"),
         ("A red-top f00023 bench-press", "G kneeling woman f00052"),
         ("C light-top f00023 walking", "E phone-man f00000"),
         ("C light-top f00023 walking", "G kneeling woman f00052"),
         ("B red-top f00052 sitting", "D light-top f00052 sitting"),
         ("E phone-man f00000", "G kneeling woman f00052"),
         ("E phone-man f00000", "H standing woman f00000"),
         ("B red-top f00052 sitting", "G kneeling woman f00052")]
for a, b in pairs:
    print(f"cos({a[:12]} , {b[:12]}) = {cos(a, b):.3f}")

print("\n--- BoT-SORT gate check ---")
print("appearance_thresh=0.8 requires cos > 0.8 (emb_dist/2 > 0.1 -> rejected)")
print("appearance_thresh=0.6 requires cos > 0.6 ; 0.5 requires cos > 0.5")
