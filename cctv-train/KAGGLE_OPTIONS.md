# cam04-cctv v1 — three routes to Friday (written 25 Nov 2026, ~21:00 PKT)

## The blocker (verified tonight, 3 ways — live chat 25 Nov ~20:58 PKT)
The 86 hand-annotated images (650 boxes: barbell 358, weight_plate 292) are
locked inside Roboflow. Export needs a dataset version; creating one hits
"Credit Limit Reached" (0 prepaid credits, reset 1 Dec). UI has no export
button, API export endpoints 404, SDK only downloads from a version.

## Route A — $60 Roboflow credits (best data, costs money)
Buy 15 credits ($60) → version 1 generates (86 imgs, 69/9/8, 640px, draft
already saved) → export YOLO zip → train on Kaggle with
`kaggle_train_cam04cctv.py` (YOLO26m, 300 epochs, imgsz 640). Tonight.
Data: his own hand labels — the cleanest option.

## Route B — Pseudo-labeling on Kaggle (free, tonight, noisier)
`kaggle_pseudo_label_cam04cctv.py`: Grounding DINO
(`IDEA-Research/grounding-dino-base`, verified HF id) auto-labels the 405
local frames on Kaggle's free T4 x2, then YOLO26m trains on those labels.
Needs: the 405 frames uploaded to Kaggle as a dataset (90MB, local at
`cctv-train/frames/`) + his `kaggle.json` (already asked for in chat).
Honest limits: plates are small/dense — DINO will merge neighbours and miss
small ones; "barbell" can fire on dumbbells (script filters IoU > 0.5
overlap). Spot-check ~20 images before training. Goal is demo-grade:
plates/barbell firing at conf ≥ 0.25 (old models peaked at 0.029 / 0.004).

## Route C — Re-annotate locally (free, cleanest free data, ~1–1.5 h of his time)
LabelImg on Windows, YOLO format, on the local 405 frames — no Roboflow,
no credits. His observed pace in Roboflow: ~87 images in ~1h15m, so 86
images ≈ 1–1.5 h tonight. Then train on Kaggle with
`kaggle_train_cam04cctv.py`. Pick any 86 good frames, mixed 30 Oct + 3 Nov,
different times of day. Downside: redoes work already done in Roboflow.

## Kaggle facts (verified 25 Nov 2026)
Free GPU is now T4 x2 only (2× 16GB; P100 retired 15 Sep 2026). ~30 GPU-hours
/week, resets Sat 00:00 UTC, 12 h sessions, 20 GB output saved. Phone
verification once. No card. Time guide: Roboflow took ~1h37m for 2,251
images × 300 epochs; 86–405 images is far less — well under an hour of GPU.

## After training (any route)
Download best.pt + best.onnx → `~/workspace/all-rack/weights/cam04cctv-v1.onnx`
→ re-run `scripts/cam04_integration_check.py` on the 2-min clip (1 fps,
conf 0.25, imgsz 1280). Success bar: plates/barbell firing on the rack.

## If no route lands by Thu evening
Friday demo still works without the retrain: person (121/121 frames) +
dumbbell (105/121) + ReID tracking + check-in scoreboard + scoring are all
ready; plates/barbell stay a known gap, shown as capability (98.8% val mAP
on close-ups) not live CCTV detection.
