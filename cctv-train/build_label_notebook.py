#!/usr/bin/env python3
"""Build the Kaggle labeling notebook (Kernel A) for cam04-cctv pseudo-labeling.

Kernel A: Grounding DINO labels the 405 CAM 04 frames, builds the 80/10/10
YOLO dataset, and renders 20 annotated spot-check images.
Everything lands in /kaggle/working (kernel output) so it can be downloaded
and visually verified BEFORE any training happens.
"""
import nbformat as nbf

nb = nbf.v4.new_notebook()
nb.metadata = {
    "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
    "language_info": {"name": "python", "version": "3.10.0"},
}

cells = []

cells.append(nbf.v4.new_markdown_cell("""# cam04-cctv v1 — pseudo-labeling (Kernel A: LABEL ONLY)

Grounding DINO auto-labels the 405 CAM 04 CCTV frames (weight_plate + barbell),
builds the 80/10/10 YOLO dataset, and renders 20 annotated spot-check images.

**This kernel does NOT train.** After it finishes, the labels + spot-check images
are downloaded and visually verified. Training (Kernel B) only runs if the
spot-check looks right and the labeling stats are sane (expect ~3-8 boxes/image;
hand labels averaged 7.5).
"""))

cells.append(nbf.v4.new_code_cell("""# Cell 1 — setup
!pip install -q transformers==5.24.1  # pinned: 5.x renamed box_threshold -> threshold
import torch
print("torch:", torch.__version__)
print("cuda:", torch.cuda.is_available(), torch.cuda.get_device_name(0) if torch.cuda.is_available() else "none")
import transformers
print("transformers:", transformers.__version__)
"""))

cells.append(nbf.v4.new_code_cell("""# Cell 2 — pseudo-label all frames with Grounding DINO
import os, glob, json
import torch
from PIL import Image
from transformers import AutoProcessor, AutoModelForZeroShotObjectDetection

# Find the mounted dataset. Kaggle mounts vary by runtime:
# /kaggle/input/<slug>, /kaggle/input/datasets/<slug>, or the owner-nested
# /kaggle/input/datasets/<owner>/<slug> (observed 25 Nov 2026: the dataset
# actually mounted at /kaggle/input/datasets/adeelumer123/cam04-frames,
# which is why v3 errored). Search recursively so any nesting works; pick
# whichever actually has the frames (or a zip of them); fail loudly otherwise.
_CANDIDATES = ["/kaggle/input/cam04-frames", "/kaggle/input/datasets/cam04-frames",
               "/kaggle/input/datasets/adeelumer123/cam04-frames"]
_CANDIDATES += [p for p in glob.glob("/kaggle/input/**/cam04-frames", recursive=True)
                if p not in _CANDIDATES]
FRAMES_DIR = None
for _c in _CANDIDATES:
    if os.path.isdir(_c) and glob.glob(os.path.join(_c, "**", "*.jpg"), recursive=True):
        FRAMES_DIR = _c
        break
    if os.path.isdir(_c) and glob.glob(os.path.join(_c, "*.zip")):
        FRAMES_DIR = _c  # has zip; extracted below
        break
if FRAMES_DIR is None:
    raise RuntimeError("cam04-frames dataset not found. /kaggle/input = "
                       + str(os.listdir("/kaggle/input")) +
                       ("; /kaggle/input/datasets = " + str(os.listdir("/kaggle/input/datasets"))
                        if os.path.isdir("/kaggle/input/datasets") else ""))
OUT_DIR = "/kaggle/working/pseudo-labels"
os.makedirs(OUT_DIR, exist_ok=True)
print("FRAMES_DIR =", FRAMES_DIR)

# The dataset may be a single zip (405 frames) — extract it first
import zipfile
_zips = glob.glob(os.path.join(FRAMES_DIR, "*.zip"))
if _zips:
    _EXTRACT = "/kaggle/working/frames"
    os.makedirs(_EXTRACT, exist_ok=True)
    with zipfile.ZipFile(_zips[0], "r") as _z:
        _z.extractall(_EXTRACT)
    FRAMES_DIR = _EXTRACT
    print("extracted", _zips[0], "->", FRAMES_DIR,
          "| frames:", len(glob.glob(os.path.join(FRAMES_DIR, "*.jpg"))))

MODEL_ID = "IDEA-Research/grounding-dino-base"
device = "cuda" if torch.cuda.is_available() else "cpu"
processor = AutoProcessor.from_pretrained(MODEL_ID)
model = AutoModelForZeroShotObjectDetection.from_pretrained(MODEL_ID).to(device)

TEXT = "weight plate . barbell . dumbbell ."
BOX_THRESHOLD = 0.35
TEXT_THRESHOLD = 0.25

def iou(a, b):
    ax1, ay1, ax2, ay2 = a; bx1, by1, bx2, by2 = b
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    iw, ih = max(0, ix2 - ix1), max(0, iy2 - iy1)
    inter = iw * ih
    if inter == 0: return 0.0
    return inter / ((ax2 - ax1) * (ay2 - ay1) + (bx2 - bx1) * (by2 - by1) - inter)

CLASS_ID = {"weight_plate": 0, "barbell": 1}
summary = {}
for img_path in sorted(glob.glob(os.path.join(FRAMES_DIR, "**", "*.jpg"), recursive=True)):
    image = Image.open(img_path).convert("RGB")
    w, h = image.size
    inputs = processor(images=image, text=TEXT, return_tensors="pt").to(device)
    with torch.no_grad():
        outputs = model(**inputs)
    res = processor.post_process_grounded_object_detection(
        outputs, inputs.input_ids, threshold=BOX_THRESHOLD,
        text_threshold=TEXT_THRESHOLD, target_sizes=[(h, w)])[0]
    boxes = res["boxes"].tolist(); labels = res["labels"]
    kept = []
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
        f.write("\\n".join(lines))
    summary[name] = {c: sum(1 for k in kept if k[0] == c) for c in CLASS_ID}

total = {c: sum(s.get(c, 0) for s in summary.values()) for c in CLASS_ID}
n_img = len(summary)
avg = round(sum(total.values()) / max(1, n_img), 2)
zero = sum(1 for s in summary.values() if sum(s.values()) == 0)
print("images labelled:", n_img)
print("pseudo boxes:", total, "| avg per image:", avg)
print("images with ZERO boxes:", zero)
stats = {"images": n_img, "boxes": total, "avg_per_image": avg,
         "zero_box_images": zero, "per_image": summary}
with open("/kaggle/working/label_summary.json", "w") as f:
    json.dump(stats, f, indent=2)
print("saved /kaggle/working/label_summary.json")
# QUALITY GATE: expect ~3-8 boxes/image (hand labels averaged 7.5).
# If avg < 2 or > 15, or many zero-box images, STOP here — do not train.
"""))

cells.append(nbf.v4.new_code_cell("""# Cell 3 — build the YOLO dataset + split (80/10/10, seed 42)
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
    f.write("train: " + os.path.join(DST, "train", "images") + "\\n"
            "val: " + os.path.join(DST, "val", "images") + "\\n"
            "test: " + os.path.join(DST, "test", "images") + "\\n"
            "nc: 2\\nnames: ['weight_plate', 'barbell']\\n")
print({k: len(v) for k, v in splits.items()}, "->", DST)
"""))

cells.append(nbf.v4.new_code_cell("""# Cell 4 — spot-check: draw the kept boxes on 20 frames and save them
# (downloaded and visually inspected before any training happens)
from PIL import Image, ImageDraw, ImageFont
import random
random.seed(7)
SC_DIR = "/kaggle/working/spotcheck"
os.makedirs(SC_DIR, exist_ok=True)
CLASS_NAMES = ["weight_plate", "barbell"]
COLORS = {"weight_plate": (255, 0, 255), "barbell": (0, 200, 255)}

with_boxes = [nm for nm, s in summary.items() if sum(s.values()) > 0]
zero_box = [nm for nm, s in summary.items() if sum(s.values()) == 0]
oct30 = [nm for nm in with_boxes if nm.startswith("30oct")]
nov03 = [nm for nm in with_boxes if nm.startswith("03nov")]
pick = random.sample(oct30, min(8, len(oct30))) + random.sample(nov03, min(9, len(nov03)))
pick += random.sample(zero_box, min(3, len(zero_box)))
print("spot-check images:", len(pick), "| with boxes:", len(pick) - min(3, len(zero_box)),
      "| zero-box:", min(3, len(zero_box)))

for nm in sorted(pick):
    src_img = glob.glob(os.path.join(FRAMES_DIR, "**", nm + ".jpg"), recursive=True)[0]
    img = Image.open(src_img).convert("RGB")
    w, h = img.size
    d = ImageDraw.Draw(img)
    lbl_path = os.path.join(OUT_DIR, nm + ".txt")
    n_boxes = 0
    if os.path.exists(lbl_path):
        for line in open(lbl_path):
            parts = line.split()
            if len(parts) != 5:
                continue
            cid, cx, cy, bw, bh = int(parts[0]), *map(float, parts[1:])
            x1, y1 = (cx - bw / 2) * w, (cy - bh / 2) * h
            x2, y2 = (cx + bw / 2) * w, (cy + bh / 2) * h
            cname = CLASS_NAMES[cid]
            col = COLORS[cname]
            d.rectangle([x1, y1, x2, y2], outline=col, width=3)
            d.text((x1 + 2, max(0, y1 - 14)), cname, fill=col)
            n_boxes += 1
    img.save(os.path.join(SC_DIR, f"{nm}_boxes{n_boxes}.jpg"), quality=88)
print("saved annotated spot-check frames to", SC_DIR)
"""))

nb.cells = cells
out = "/home/hatch/workspace/all-rack/cctv-train/kaggle-pkg/cam04cctv-pseudo-label.ipynb"
nbf.write(nb, out)
print("wrote", out, "cells:", len(cells))
