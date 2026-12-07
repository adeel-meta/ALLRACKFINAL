#!/usr/bin/env python3
"""Crop probe: does Grounding DINO see 'weight plate' when the rack region is
cropped + upscaled? Tests whether a tiling/crop labeling pass can rescue
plate pseudo-labels, or whether plain DINO is a dead end for plates."""
import os
import torch
from PIL import Image
from transformers import AutoProcessor, AutoModelForZeroShotObjectDetection

MODEL_ID = "IDEA-Research/grounding-dino-base"
SRC = "/home/hatch/workspace/all-rack/cctv-train/frames/03nov_1702_0001.jpg"
TEXT = "weight plate . barbell . dumbbell ."
# (name, left, upper, right, lower) in the 1280x720 frame
CROPS = [
    ("plate-tree-left", 0, 350, 320, 720),
    ("center-rack", 350, 280, 800, 560),
    ("right-rack", 800, 250, 1280, 720),
]

print("torch:", torch.__version__, flush=True)
processor = AutoProcessor.from_pretrained(MODEL_ID)
model = AutoModelForZeroShotObjectDetection.from_pretrained(MODEL_ID)
model.eval()

base = Image.open(SRC).convert("RGB")
for name, l, u, r, d in CROPS:
    crop = base.crop((l, u, r, d))
    # upscale 2x so small plates are bigger for the model
    crop = crop.resize((crop.width * 2, crop.height * 2), Image.LANCZOS)
    w, h = crop.size
    inputs = processor(images=crop, text=TEXT, return_tensors="pt")
    with torch.no_grad():
        outputs = model(**inputs)
    res = processor.post_process_grounded_object_detection(
        outputs, inputs.input_ids, threshold=0.15,
        text_threshold=0.15, target_sizes=[(h, w)])[0]
    boxes, labels, scores = res["boxes"].tolist(), res["labels"], res["scores"].tolist()
    print(f"\n=== crop {name} ({l},{u},{r},{d}) -> {w}x{h}: {len(boxes)} boxes @0.15 ===", flush=True)
    for b, lab, s in sorted(zip(boxes, labels, scores), key=lambda t: -t[2])[:15]:
        print(f"  {s:.3f}  {lab!r}  box={[round(v) for v in b]}", flush=True)
print("\nDONE", flush=True)
