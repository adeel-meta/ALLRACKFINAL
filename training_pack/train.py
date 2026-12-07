#!/usr/bin/env python3
"""Fine-tune a YOLOv8 detector for ALL Rack (person / dumbbell / weight_plate).

Runs on the GPU machine (not the CPU-only dev VM).

Example:
    python train.py --data merged/data.yaml --model yolov8m.pt --epochs 100 --imgsz 1280
    python train.py --data merged/data.yaml --model yolov8m.pt --epochs 100 --export

After training:
    - best weights: runs/detect/<name>/weights/best.pt
    - metrics + confusion matrix: runs/detect/<name>/
Use --export to also write best.onnx next to best.pt (deployment-friendly).
"""
import argparse
import os
import sys


def main():
    ap = argparse.ArgumentParser(description="Fine-tune YOLOv8 for ALL Rack")
    ap.add_argument("--data", required=True, help="Path to data.yaml (from merge_datasets.py)")
    ap.add_argument("--model", default="yolov8m.pt",
                    help="Starting checkpoint: yolov8m.pt (default) or yolov8n-oiv7.pt")
    ap.add_argument("--epochs", type=int, default=100)
    ap.add_argument("--imgsz", type=int, default=1280,
                    help="Train image size; 1280 helps small dense dumbbells")
    ap.add_argument("--batch", default=-1, help="Batch size (-1 = auto)")
    ap.add_argument("--name", default="all-rack-v1", help="Run name under runs/detect/")
    ap.add_argument("--patience", type=int, default=20, help="Early-stopping patience")
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--device", default=None, help="e.g. 0 ; default = auto")
    ap.add_argument("--resume", action="store_true", help="Resume last run")
    ap.add_argument("--export", action="store_true", help="Export best.pt to ONNX after training")
    ap.add_argument("--project", default="runs/detect")
    args = ap.parse_args()

    if not os.path.isfile(args.data):
        sys.exit(f"data.yaml not found: {args.data}")

    try:
        import torch
    except ImportError:
        sys.exit("torch not installed. See requirements-gpu.txt")
    print(f"torch {torch.__version__}, cuda_available={torch.cuda.is_available()}")
    if torch.cuda.is_available():
        print("GPU:", torch.cuda.get_device_name(0))

    from ultralytics import YOLO

    batch = int(args.batch) if str(args.batch).lstrip("-").isdigit() else args.batch
    model = YOLO(args.model)
    model.train(
        data=args.data,
        epochs=args.epochs,
        imgsz=args.imgsz,
        batch=batch,
        name=args.name,
        patience=args.patience,
        workers=args.workers,
        device=args.device,
        project=args.project,
        exist_ok=False,
        resume=args.resume,
        # augmentation tuned for dense small objects; keep mosaic on
        mosaic=1.0,
        copy_paste=0.1,
        hsv_h=0.015, hsv_s=0.7, hsv_v=0.4,
        fliplr=0.5,
        seed=7,
    )

    run_dir = os.path.join(args.project, args.name)
    best = os.path.join(run_dir, "weights", "best.pt")
    print("\n=== validation on best.pt ===")
    metrics = model.val(data=args.data, split="val")
    print(f"mAP50-95: {metrics.box.map:.4f}  mAP50: {metrics.box.map50:.4f}")

    if args.export and os.path.isfile(best):
        print("\n=== exporting ONNX ===")
        m = YOLO(best)
        onnx_path = m.export(format="onnx", imgsz=[args.imgsz, args.imgsz])
        print("exported:", onnx_path)

    print("\nDone.")
    print("best.pt :", best)
    print("results :", run_dir)


if __name__ == "__main__":
    main()
