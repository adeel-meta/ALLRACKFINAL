#!/usr/bin/env python3
"""Local Grounding DINO probe (transformers 5.24.1, CPU) — diagnose why the
Kaggle labeling kernel produced 0 boxes for the first 99 frames and a
KeyError 'barbell dumbbell' on the 100th. Prints RAW detections (all labels
+ scores) at a low threshold so the score distribution is visible."""
import os, sys
import torch
from PIL import Image
from transformers import AutoProcessor, AutoModelForZeroShotObjectDetection

MODEL_ID = "IDEA-Research/grounding-dino-base"
FRAMES = [
    "/home/hatch/workspace/all-rack/cctv-train/frames/03nov_1702_0001.jpg",
    "/home/hatch/workspace/all-rack/cctv-train/frames/03nov_1822_0020.jpg",
    "/home/hatch/workspace/all-rack/cctv-train/frames/30oct_1657_0001.jpg",
]
TEXT = "weight plate . barbell . dumbbell ."

print("torch:", torch.__version__, "| cuda:", torch.cuda.is_available())
processor = AutoProcessor.from_pretrained(MODEL_ID)
model = AutoModelForZeroShotObjectDetection.from_pretrained(MODEL_ID)
model.eval()

for path in FRAMES:
    image = Image.open(path).convert("RGB")
    w, h = image.size
    inputs = processor(images=image, text=TEXT, return_tensors="pt")
    with torch.no_grad():
        outputs = model(**inputs)
    # Low thresholds to see EVERYTHING the model returns
    res = processor.post_process_grounded_object_detection(
        outputs, inputs.input_ids, threshold=0.15,
        text_threshold=0.15, target_sizes=[(h, w)])[0]
    boxes = res["boxes"].tolist()
    labels = res["labels"]
    scores = res["scores"].tolist()
    print(f"\n=== {os.path.basename(path)} ({w}x{h}) — {len(boxes)} boxes @thr 0.15 ===")
    for b, l, s in sorted(zip(boxes, labels, scores), key=lambda t: -t[2])[:25]:
        print(f"  {s:.3f}  {l!r}  box={[round(v) for v in b]}")
    # Also count at the production thresholds
    res2 = processor.post_process_grounded_object_detection(
        outputs, inputs.input_ids, threshold=0.35,
        text_threshold=0.25, target_sizes=[(h, w)])[0]
    print(f"  --- @thr 0.35/0.25: {len(res2['boxes'])} boxes, "
          f"labels={list(res2['labels'])}")
print("\nDONE")
