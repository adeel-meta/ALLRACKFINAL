# ALL Rack — cam04-cctv v1 via PSEUDO-LABELING on Kaggle (free, no Roboflow)
# Prepared 2026-11-25 (Wed) night. Use ONLY if the user picks the free route.
#
# WHY THIS EXISTS: the 86 hand-annotated images (650 boxes) are locked inside
# Roboflow — export needs a dataset version, and version creation hits
# "Credit Limit Reached" (0 prepaid credits, reset 1 Dec). The main agent
# verified this 3 ways on 25 Nov night (UI: no export button; API export
# endpoints 404; SDK only downloads from a version). The $60-credit route
# unlocks the hand labels; THIS script is the free alternative: Grounding
# DINO auto-labels the same 405 local frames on Kaggle's free GPU, then
# YOLO26m trains on those auto-labels.
#
# HONEST LIMITS (say these to the user, don't hide them):
# - Auto-labels are noisier than his hand labels. Plates on CCTV are small,
#   dense and foreshortened — Grounding DINO will merge neighbouring plates
#   into one box and miss the smallest ones. The trained YOLO inherits that.
# - Goal for Friday is narrower: plates/barbell FIRE on the rack at conf
#   >= 0.25 (old models peaked at 0.029 / 0.004 — dead). This route should
#   clear that bar; it is demo-grade, not production-grade.
# - "barbell" prompt can fire on dumbbells. Mitigation is in Cell 2:
#   prompt dumbbell too, and drop barbell boxes that overlap a dumbbell
#   box by IoU > 0.5. Spot-check ~20 labelled images before training.
#
# INPUT: the 405 local frames (~/workspace/all-rack/cctv-train/frames/, 90MB)
#   uploaded to Kaggle as a dataset (zip them first). No Roboflow needed.
# OUTPUT: /kaggle/working/cam04cctv-pseudo/{train,val,test} YOLO dataset +
#   best.pt + best.onnx (same as kaggle_train_cam04cctv.py's Cell 4).
# TIME (estimate): labelling 405 frames ~10-15 min on T4 x2; training
#   405 images x 300 epochs ~30-45 min. Total well inside one 12h session
#   and the ~30 GPU-hour weekly quota (resets Sat 00:00 UTC).
#
# Cell 1 — setup
# !pip install -q transformers torch --upgrade
# import torch
# print("cuda:", torch.cuda.is_available(), torch.cuda.get_device_name(0))

# Cell 2 — pseudo-label all frames with Grounding DINO
import os, glob, json
import torch
from PIL import Image
from transformers import AutoProcessor, AutoModelForZeroShotObjectDetection

FRAMES_DIR = "/kaggle/input/cam04-frames"   # <-- the uploaded 405-frame dataset
OUT_DIR = "/kaggle/working/pseudo-labels"
os.makedirs(OUT_DIR, exist_ok=True)

MODEL_ID = "IDEA-Research/grounding-dino-base"  # verified HF id, 25 Nov 2026
device = "cuda" if torch.cuda.is_available() else "cpu"
processor = AutoProcessor.from_pretrained(MODEL_ID)
model = AutoModelForZeroShotObjectDetection.from_pretrained(MODEL_ID).to(device)

# One prompt, both classes + dumbbell (for the overlap filter). Prompts must
# be lowercase and end with a period.
TEXT = "weight plate . barbell . dumbbell ."
BOX_THRESHOLD = 0.35   # raise to 0.4 if too many junk boxes; lower to 0.3 if plates missed
TEXT_THRESHOLD = 0.25

def iou(a, b):
    ax1, ay1, ax2, ay2 = a; bx1, by1, bx2, by2 = b
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    iw, ih = max(0, ix2 - ix1), max(0, iy2 - iy1)
    inter = iw * ih
    if inter == 0: return 0.0
    return inter / ((ax2 - ax1) * (ay2 - ay1) + (bx2 - bx1) * (by2 - by1) - inter)

CLASS_ID = {"weight_plate": 0, "barbell": 1}  # must match data.yaml order
summary = {}
for img_path in sorted(glob.glob(os.path.join(FRAMES_DIR, "**", "*.jpg"), recursive=True)):
    image = Image.open(img_path).convert("RGB")
    w, h = image.size
    inputs = processor(images=image, text=TEXT, return_tensors="pt").to(device)
    with torch.no_grad():
        outputs = model(**inputs)
    res = processor.post_process_grounded_object_detection(
        outputs, inputs.input_ids, box_threshold=BOX_THRESHOLD,
        text_threshold=TEXT_THRESHOLD, target_sizes=[(h, w)])[0]
    boxes = res["boxes"].tolist(); labels = res["labels"]
    # Map phrase labels back to our classes; drop barbell boxes that are
    # really dumbbells (heavy overlap with a dumbbell box).
    kept = []  # (class_name, x1, y1, x2, y2)
    dumbbell_boxes = [b for b, l in zip(boxes, labels) if l == "dumbbell"]
    for b, l in zip(boxes, labels):
        if l == "dumbbell":
            continue
        if l == "barbell" and any(iou(b, d) > 0.5 for d in dumbbell_boxes):
            continue
        kept.append((l, *b))
    name = os.path.splitext(os.path.basename(img_path))[0]
    lines = []
    for cls, x1, y1, x2, y2 in kept:
        cx, cy = ((x1 + x2) / 2) / w, ((y1 + y2) / 2) / h
        bw, bh = (x2 - x1) / w, (y2 - y1) / h
        lines.append(f"{CLASS_ID[cls]} {cx:.6f} {cy:.6f} {bw:.6f} {bh:.6f}")
    with open(os.path.join(OUT_DIR, name + ".txt"), "w") as f:
        f.write("\n".join(lines))
    summary[name] = {c: sum(1 for k in kept if k[0] == c) for c in CLASS_ID}

total = {c: sum(s.get(c, 0) for s in summary.values()) for c in CLASS_ID}
print("images labelled:", len(summary))
print("pseudo boxes:", total, "| avg per image:",
      round(sum(total.values()) / max(1, len(summary)), 1))
print("images with ZERO boxes:", sum(1 for s in summary.values() if sum(s.values()) == 0))
# Sanity bar before training: expect roughly 3-8 boxes/image (hand labels
# averaged 7.5). If the average is <2 or >15, adjust thresholds and re-run
# Cell 2 — do NOT train on junk labels. Spot-check 20 images visually first.

# Cell 3 — build the YOLO dataset + split (80/10/10, same as the v1 draft)
import random, shutil
random.seed(42)
names = sorted(summary)
random.shuffle(names)
n = len(names)
splits = {"train": names[: int(n * 0.8)],
          "val": names[int(n * 0.8): int(n * 0.9)],
          "test": names[int(n * 0.9):]}
DST = "/kaggle/working/cam04cctv-pseudo"
for split, items in splits.items():
    for kind in ("images", "labels"):
        os.makedirs(os.path.join(DST, split, kind), exist_ok=True)
    for nm in items:
        src_img = glob.glob(os.path.join(FRAMES_DIR, "**", nm + ".jpg"), recursive=True)[0]
        shutil.copy(src_img, os.path.join(DST, split, "images", nm + ".jpg"))
        shutil.copy(os.path.join(OUT_DIR, nm + ".txt"),
                    os.path.join(DST, split, "labels", nm + ".txt"))
with open(os.path.join(DST, "data.yaml"), "w") as f:
    f.write("train: " + os.path.join(DST, "train", "images") + "\n"
            "val: " + os.path.join(DST, "val", "images") + "\n"
            "test: " + os.path.join(DST, "test", "images") + "\n"
            "nc: 2\nnames: ['weight_plate', 'barbell']\n")
print({k: len(v) for k, v in splits.items()}, "->", DST)

# Cell 4 — train YOLO26m (same recipe as kaggle_train_cam04cctv.py)
from ultralytics import YOLO
model = YOLO("yolo26m.pt")
model.train(data=os.path.join(DST, "data.yaml"), epochs=300, imgsz=640,
            batch=16, device=0, workers=2, patience=50, save_period=50,
            project="/kaggle/working/cam04cctv-pseudo-train", name="v1-pseudo-yolo26m")
metrics = model.val()
print("pseudo-label val mAP50:", metrics.box.map50)
best = YOLO("/kaggle/working/cam04cctv-pseudo-train/v1-pseudo-yolo26m/weights/best.pt")
print("ONNX:", best.export(format="onnx", imgsz=640, opset=12))
# After download, place as ~/workspace/all-rack/weights/cam04cctv-v1.onnx and
# re-run scripts/cam04_integration_check.py on the 2-min clip (1 fps,
# conf 0.25, imgsz 1280). Success bar: plates/barbell firing on the rack.
