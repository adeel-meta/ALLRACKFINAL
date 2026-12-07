#!/usr/bin/env python3
"""Build the Kaggle training notebook (Kernel B) for cam04-cctv v1.

Kernel B: trains YOLO26m on the pseudo-labeled dataset (created from Kernel A
output, uploaded as dataset adeelumer123/cam04cctv-pseudo), validates, and
exports ONNX. best.pt + best.onnx are copied to /kaggle/working/ (kernel output).
Only run AFTER the labeling spot-check gate passes.
"""
import nbformat as nbf

nb = nbf.v4.new_notebook()
nb.metadata = {
    "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
    "language_info": {"name": "python", "version": "3.10.0"},
}

cells = []

cells.append(nbf.v4.new_markdown_cell("""# cam04-cctv v1 — training (Kernel B: TRAIN)

Trains YOLO26m on the pseudo-labeled dataset (Grounding DINO labels from
Kernel A, verified by visual spot-check). Classes: weight_plate + barbell.
Outputs best.pt + best.onnx for the CAM 04 integration check.
"""))

cells.append(nbf.v4.new_code_cell("""# Cell 1 — setup
!pip install -q ultralytics
import torch
print("torch:", torch.__version__)
print("cuda:", torch.cuda.is_available(), torch.cuda.get_device_name(0) if torch.cuda.is_available() else "none")
import ultralytics
print("ultralytics:", ultralytics.__version__)
"""))

cells.append(nbf.v4.new_code_cell("""# Cell 2 — locate the pseudo-labeled dataset + write data.yaml
import os, glob

DS = "/kaggle/input/cam04cctv-pseudo"
for split in ("train", "val", "test"):
    imgs = glob.glob(os.path.join(DS, split, "images", "*.jpg"))
    lbls = glob.glob(os.path.join(DS, split, "labels", "*.txt"))
    print(split, "images:", len(imgs), "labels:", len(lbls))
    assert len(imgs) == len(lbls) and len(imgs) > 0, f"bad split {split}"

with open(os.path.join(DS, "data.yaml"), "w") as f:
    f.write("train: " + os.path.join(DS, "train", "images") + "\\n"
            "val: " + os.path.join(DS, "val", "images") + "\\n"
            "test: " + os.path.join(DS, "test", "images") + "\\n"
            "nc: 2\\nnames: ['weight_plate', 'barbell']\\n")
print(open(os.path.join(DS, "data.yaml")).read())
"""))

cells.append(nbf.v4.new_code_cell("""# Cell 3 — train YOLO26m (300 epochs, imgsz 640, batch 16)
from ultralytics import YOLO
import os, shutil

model = YOLO("yolo26m.pt")
model.train(data="/kaggle/input/cam04cctv-pseudo/data.yaml", epochs=300, imgsz=640,
            batch=16, device=0, workers=2, patience=50, save_period=50,
            project="/kaggle/working/cam04cctv-pseudo-train", name="v1-pseudo-yolo26m")
metrics = model.val()
print("pseudo-label val mAP50:", metrics.box.map50)
print("per-class mAP50:", metrics.box.map50.tolist() if hasattr(metrics.box.map50, "tolist") else metrics.box.map50)
print("per-class AP50:", metrics.box.ap50 if hasattr(metrics.box, "ap50") else "n/a")
"""))

cells.append(nbf.v4.new_code_cell("""# Cell 4 — export ONNX + stage best.pt / best.onnx as kernel output
best = YOLO("/kaggle/working/cam04cctv-pseudo-train/v1-pseudo-yolo26m/weights/best.pt")
print("ONNX:", best.export(format="onnx", imgsz=640, opset=12))
src_pt = "/kaggle/working/cam04cctv-pseudo-train/v1-pseudo-yolo26m/weights/best.pt"
src_onnx = "/kaggle/working/cam04cctv-pseudo-train/v1-pseudo-yolo26m/weights/best.onnx"
shutil.copy(src_pt, "/kaggle/working/cam04cctv-v1.pt")
shutil.copy(src_onnx, "/kaggle/working/cam04cctv-v1.onnx")
print("staged /kaggle/working/cam04cctv-v1.pt :", os.path.getsize("/kaggle/working/cam04cctv-v1.pt"))
print("staged /kaggle/working/cam04cctv-v1.onnx:", os.path.getsize("/kaggle/working/cam04cctv-v1.onnx"))
"""))

nb.cells = cells
out = "/home/hatch/workspace/all-rack/cctv-train/kaggle-pkg/cam04cctv-v1-train.ipynb"
nbf.write(nb, out)
print("wrote", out, "cells:", len(cells))
