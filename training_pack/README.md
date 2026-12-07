# ALL Rack — GPU Training Pack

Everything needed to fine-tune the dumbbell/plate detector on a GPU machine.
(Our benchmarks proved stock YOLO — COCO *and* OpenImages *and* YOLO-World —
scores **zero** on dense rack CCTV views. Fine-tuning is not optional.)

## Contents

| File | Purpose |
|---|---|
| `train.py` | Fine-tune YOLOv8 (default `yolov8m.pt`, `imgsz=1280` for small dense dumbbells). Validates + optionally exports ONNX |
| `train_colab.ipynb` | **Same training on FREE Colab GPU** — use this if your PC has no NVIDIA GPU |
| `merge_datasets.py` | Merge N YOLO datasets → ONE clean set: class remap, box validation, sha256 dedup, train/val split, `report.json` |
| `class_map.json` | Target classes (`person`, `dumbbell`, `weight_plate`) + known source aliases — extend as needed |
| `data.yaml.template` | Template for hand-built datasets (`merge_datasets.py` writes its own) |
| `LABELING_GUIDE.md` | What/how to label: 200–300 diverse frames per camera, box rules, QA gate |
| `requirements-gpu.txt` | GPU-machine pip requirements |

## Step 0 — GPU machine setup

**No NVIDIA GPU on your PC?** Skip local setup — use the free Colab GPU instead:
1. Build `merged.zip` on your PC (Step 2 below — merging needs no GPU)
2. Upload `merged.zip` to Google Drive in a folder named `all-rack`
3. Open `train_colab.ipynb` in Colab (File → Upload notebook), **Runtime → Run all**

**With an NVIDIA GPU:**

```bash
python -m venv allrack-gpu && source allrack-gpu/bin/activate
pip install torch torchvision --index-url https://download.pytorch.org/whl/cu121
pip install -r requirements-gpu.txt
python -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0))"
```

Copy this whole `training_pack/` folder to the GPU machine.

## Step 1 — Get labeled data (pick A, B, or both)

**Option A — Roboflow Universe (fastest start):**
1. Free signup at roboflow.com → get API key
2. Download in **YOLOv8** format:
   - `Dumbells and Kettlebells v15` (has `plates` class — useful for Camera 3)
   - `dumbbell` by smhrd
   - `barbells-detector`
3. Each download is a YOLO dataset folder with its own `data.yaml`

**Option B — Label client footage (highest value — do this regardless):**
1. Get the 2–5 min RAW clips per camera
2. `python scripts/extract_frames.py --video cam1_raw.mp4 --camera cam1 --mode diverse --n 300`
3. Label per `LABELING_GUIDE.md` (Roboflow Annotate / CVAT / Label Studio → export YOLOv8)

## Step 2 — Merge + clean

```bash
python merge_datasets.py \
  --sources roboflow_dumbbells_v15  roboflow_dumbbell_smhrd  my_labeled_cam1 \
  --class-map class_map.json \
  --out merged --val-frac 0.1 --seed 7
```

Read `merged/report.json`: check `duplicates`, `invalid_boxes`, `boxes_per_class`.
If a source's alias is missing from `class_map.json`, add it and re-run.

## Step 3 — Train

```bash
python train.py --data merged/data.yaml --model yolov8m.pt --epochs 100 --imgsz 1280
# optional: --export  (writes best.onnx for deployment)
```

- Starts from COCO-pretrained `yolov8m` (`-m` beats `-n` on small objects; use `-l`/`-x` only if VRAM allows).
- `imgsz=1280` matters: dense rack dumbbells are tiny at 640.
- Early stopping (`patience=20`) guards against overfitting small datasets.
- Watch `results.png`: box loss should fall steadily; val mAP50 should climb.

## Step 4 — Evaluate (the gate that matters)

```bash
yolo val model=runs/detect/all-rack-v1/weights/best.pt data=merged/data.yaml
```

- Target: **dumbbell recall ≥ 85% on held-out CLIENT frames** (not web photos).
- Then run the event-level check from `FRAME_EXTRACTION_PLAN.md` (Exp2 decision rule).
- If recall < 85%: label more hard frames (occlusion, crowds) and retrain — don't just add epochs.

## Step 5 — Hand over

- `runs/detect/all-rack-v1/weights/best.pt` (+ `best.onnx` if exported)
- Per SOW §23/§24: client gets weights + training code + `merged/` dataset + this pack after full payment, with repo access during development.

## Notes

- Training on the CPU-only dev VM is NOT viable (hours→days, restarts kill jobs). GPU machine only.
- Never train the model to find racks/machines — fixed ROI polygons (see `FRAME_EXTRACTION_PLAN.md` §5).
- Keep `train.py`/`merge_datasets.py` under version control; the `merged/` dataset is a build artifact — back it up.
