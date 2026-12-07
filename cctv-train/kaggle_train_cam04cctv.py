# ALL Rack — cam04-cctv v1 training on Kaggle (free GPU T4 x2)
# Prepared 2026-11-25 (Wed) night for the Friday 27 Nov demo.
# Dataset: 86 annotated CAM 04 frames (69 train / 9 val / 8 test),
#   classes: weight_plate, barbell — 650 boxes total (barbell 358, weight_plate 292).
#   Source: Roboflow project cam04-cctv (adeels-workspace-5nyfd), version 1 draft.
# Why Kaggle: Roboflow workspace credits are 0 ("Credit Limit Reached" on
#   Create, reset 1 Dec) so Roboflow training is blocked; $60 for 15 credits
#   is the paid alternative. Kaggle gives ~30 free GPU-hours/week on T4 x2,
#   12 h sessions, no card — phone verification once.
#
# HOW TO RUN (see KAGGLE_STEPS.md next to this file for the click-by-click):
#   1. Export the dataset from Roboflow as YOLOv8/Ultralytics format (zip).
#      >>> This is the ONE unverified step: version creation is credit-blocked,
#          so first check whether Export works on the saved v1 draft. <<<
#   2. Upload the zip as a Kaggle Dataset (e.g. name: cam04-cctv).
#   3. New Kaggle Notebook -> Settings -> Accelerator: GPU T4 x2 ->
#      Add Input: the cam04-cctv dataset -> paste this file's cells -> Run All.
#   4. Download best.pt + best.onnx from /kaggle/working when it finishes,
#      then re-test on the 2-min CAM 04 clip with the local integration script.
#
# Cell 1 — setup (Kaggle notebook: run as its own cell)
# !pip install -q ultralytics
# import torch
# print("cuda:", torch.cuda.is_available(), "| gpus:", torch.cuda.device_count())
# !nvidia-smi --query-gpu=name,memory.total --format=csv

# Cell 2 — locate the dataset (adjust the path to your uploaded dataset name)
import os, glob

DATASET_DIR = "/kaggle/input/cam04-cctv"   # <-- change if your dataset slug differs
yaml_candidates = glob.glob(os.path.join(DATASET_DIR, "**", "data.yaml"), recursive=True)
assert yaml_candidates, f"data.yaml not found under {DATASET_DIR} — check the dataset upload"
DATA_YAML = yaml_candidates[0]
print("data.yaml:", DATA_YAML)
print(open(DATA_YAML).read())
# Expected content: nc: 2, names: ['weight_plate', 'barbell'] (order as exported)
# If names are in a different order, the trained model still works — the
# local test script must read class names from THIS data.yaml, not assume order.

# Cell 3 — train (YOLO26m, same family Roboflow used for plates/barbell v1)
from ultralytics import YOLO

model = YOLO("yolo26m.pt")  # downloads ~50MB weights on first use
results = model.train(
    data=DATA_YAML,
    epochs=300,
    imgsz=640,          # matches the v1 draft (resize 640) and the old models
    batch=16,           # T4 16GB: safe for 640px, 2 classes, 86 images
    device=0,
    workers=2,
    project="/kaggle/working/cam04cctv",
    name="v1-yolo26m",
    patience=50,        # stop early if val stops improving — saves quota
    save_period=50,     # keep a mid-run checkpoint in case the session drops
    verbose=True,
)
# Time guide (estimate, not a promise): Roboflow took ~1h37m for 2,251 images
# x 300 epochs. 86 images is ~26x smaller, so expect well under an hour on T4 x2.

# Cell 4 — validate + export for the local ONNX pipeline
metrics = model.val()
print("mAP50:", metrics.box.map50, "| mAP50-95:", metrics.box.map)

best_pt = "/kaggle/working/cam04cctv/v1-yolo26m/weights/best.pt"
best = YOLO(best_pt)
onnx_path = best.export(format="onnx", imgsz=640, opset=12)
print("ONNX exported:", onnx_path)
print("Download from /kaggle/working:")
print("  -", best_pt)
print("  - best.onnx (next to best.pt, in weights/)")
# After download, place as ~/workspace/all-rack/weights/cam04cctv-v1.onnx
# and re-run scripts/cam04_integration_check.py on the 2-min clip, same as
# the 25 Nov run (1 fps, conf 0.25, imgsz 1280). Success bar for Friday:
# plates/barbell firing on the rack at conf >= 0.25 — the old models peaked
# at 0.029 / 0.004, so anything consistently above 0.25 is a real fix.
