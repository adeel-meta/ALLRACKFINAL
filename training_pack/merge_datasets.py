#!/usr/bin/env python3
"""Merge multiple YOLO-format datasets into ONE clean training dataset.

Each source dir must contain a data.yaml (with a `names:` list) plus
images/labels in YOLO layout, e.g.:

    sourceA/
      data.yaml            # names: [dumbbell, barbell]
      images/train/*.jpg   (or flat images/*.jpg)
      labels/train/*.txt   (or flat labels/*.txt)

Class mapping JSON maps TARGET class -> list of source aliases, e.g.:

    {"dumbbell": ["dumbbell", "db", "Dumbbell"],
     "weight_plate": ["plates", "plate", "weight_plate"],
     "person": ["person"]}

Pipeline: load -> remap classes -> validate boxes -> dedupe images (sha256)
        -> stratified-ish train/val split -> write + report.json

Usage:
    python merge_datasets.py --sources srcA srcB srcC \
        --class-map class_map.json --out merged --val-frac 0.1 --seed 7
"""
import argparse
import hashlib
import json
import os
import random
import shutil
import sys

IMG_EXTS = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}


def load_names(src):
    import yaml
    with open(os.path.join(src, "data.yaml")) as fh:
        d = yaml.safe_load(fh)
    names = d.get("names")
    if isinstance(names, dict):  # {0: 'dumbbell', ...}
        names = [names[k] for k in sorted(names)]
    return [str(n) for n in names]


def find_pairs(src):
    """Return list of (image_path, label_path_or_None)."""
    pairs = []
    for split in ("train", "val", "test", ""):
        imgdir = os.path.join(src, "images", split) if split else os.path.join(src, "images")
        lbldir = os.path.join(src, "labels", split) if split else os.path.join(src, "labels")
        if not os.path.isdir(imgdir):
            continue
        for fn in sorted(os.listdir(imgdir)):
            ext = os.path.splitext(fn)[1].lower()
            if ext not in IMG_EXTS:
                continue
            lp = os.path.join(lbldir, os.path.splitext(fn)[0] + ".txt")
            pairs.append((os.path.join(imgdir, fn),
                          lp if os.path.isfile(lp) else None))
    return pairs


def parse_label(path, src_names, alias_to_target):
    """Return (valid_boxes, n_invalid). valid_boxes = [(tgt_cls, x, y, w, h)]."""
    valid, invalid = [], 0
    if path is None:
        return valid, invalid  # background image
    with open(path) as fh:
        for line in fh:
            parts = line.strip().split()
            if len(parts) != 5:
                invalid += 1
                continue
            try:
                c = int(float(parts[0]))
                x, y, w, h = map(float, parts[1:])
            except ValueError:
                invalid += 1
                continue
            if not (0 <= c < len(src_names)):
                invalid += 1
                continue
            if not (0.0 <= x <= 1.0 and 0.0 <= y <= 1.0 and 0.0 < w <= 1.0 and 0.0 < h <= 1.0):
                invalid += 1
                continue
            tgt = alias_to_target.get(src_names[c].lower())
            if tgt is None:
                invalid += 1  # class not in our target set -> drop box
                continue
            valid.append((tgt, x, y, w, h))
    return valid, invalid


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    ap = argparse.ArgumentParser(description="Merge YOLO datasets into one clean set")
    ap.add_argument("--sources", nargs="+", required=True)
    ap.add_argument("--class-map", required=True, help="JSON: target -> [source aliases]")
    ap.add_argument("--out", required=True)
    ap.add_argument("--val-frac", type=float, default=0.1)
    ap.add_argument("--seed", type=int, default=7)
    args = ap.parse_args()

    with open(args.class_map) as fh:
        class_map = json.load(fh)
    target_names = list(class_map)
    alias_to_target = {}
    for tgt, aliases in class_map.items():
        for a in aliases:
            alias_to_target[str(a).lower()] = tgt
    print("target classes:", target_names)

    items = []  # (sha, src, image_path, boxes)
    seen = set()
    report = {"sources": {}, "duplicates": 0, "invalid_boxes": 0,
              "images_dropped_no_valid_box": 0, "kept_background_images": 0}
    per_class = {t: 0 for t in target_names}

    for src in args.sources:
        if not os.path.isdir(src):
            sys.exit(f"source dir not found: {src}")
        src_names = load_names(src)
        pairs = find_pairs(src)
        s_rep = {"images": len(pairs), "kept": 0, "boxes": 0}
        for img_path, lbl_path in pairs:
            boxes, ninv = parse_label(lbl_path, src_names, alias_to_target)
            report["invalid_boxes"] += ninv
            digest = sha256_file(img_path)
            if digest in seen:
                report["duplicates"] += 1
                continue
            seen.add(digest)
            if lbl_path is not None and not boxes:
                # labeled file but nothing usable -> drop image
                report["images_dropped_no_valid_box"] += 1
                continue
            if lbl_path is None:
                report["kept_background_images"] += 1
            items.append((digest, src, img_path, boxes))
            s_rep["kept"] += 1
            s_rep["boxes"] += len(boxes)
            for b in boxes:
                per_class[b[0]] += 1
        report["sources"][src] = s_rep

    rng = random.Random(args.seed)
    rng.shuffle(items)
    n_val = int(len(items) * args.val_frac)
    val_items, train_items = items[:n_val], items[n_val:]

    out = args.out
    for split, subset in (("train", train_items), ("val", val_items)):
        idir = os.path.join(out, "images", split)
        ldir = os.path.join(out, "labels", split)
        os.makedirs(idir, exist_ok=True)
        os.makedirs(ldir, exist_ok=True)
        for i, (digest, src, img_path, boxes) in enumerate(subset):
            ext = os.path.splitext(img_path)[1].lower()
            stem = f"{split}_{i:06d}_{digest[:8]}"
            shutil.copy2(img_path, os.path.join(idir, stem + ext))
            tgt_ids = {t: idx for idx, t in enumerate(target_names)}
            with open(os.path.join(ldir, stem + ".txt"), "w") as fh:
                for (t, x, y, w, h) in boxes:
                    fh.write(f"{tgt_ids[t]} {x:.6f} {y:.6f} {w:.6f} {h:.6f}\n")

    import yaml
    with open(os.path.join(out, "data.yaml"), "w") as fh:
        yaml.safe_dump({
            "path": os.path.abspath(out),
            "train": "images/train",
            "val": "images/val",
            "nc": len(target_names),
            "names": target_names,
        }, fh, sort_keys=False)

    report["total_images"] = len(items)
    report["train"] = len(train_items)
    report["val"] = len(val_items)
    report["boxes_per_class"] = per_class
    with open(os.path.join(out, "report.json"), "w") as fh:
        json.dump(report, fh, indent=2)

    print(json.dumps(report, indent=2))
    print("merged dataset ->", os.path.abspath(out))


if __name__ == "__main__":
    main()
