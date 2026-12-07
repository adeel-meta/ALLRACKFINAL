"""Calibrate TWO-ROW per-slot positions for ALL Rack (CAM 04) on the
native 2560x1440 Nov-24 video.

Why two rows: the rack has two rows of dumbbells that project to nearly
identical 1-D rail positions (pairs 0.000-0.005 apart in t). A 1-D rail
collapses each pair into one razor-thin slot, so detection jitter flips
slots empty and manufactures phantom takes. The two rows separate
cleanly in the SIGNED PERPENDICULAR distance d from the rail line:
  Row A (front/main): d in [-9, +26]   (~25 dumbbells)
  Row B (back/second): d in [-57, -50] (~9 dumbbells)
with a clean empty gap d in [-43, -16] at every timestamp checked
(t=0, 60, 300, 608, 615, 630, 650). A split at d=-25 separates them.

Method: detect dumbbells on a full-rack frame (t=60s), compute (t, d)
for each, split by d, and within each row sort by t and set slot
boundaries to midpoints between adjacent centres (same rule as
calibrate_slots.py, but per row). Slot indices are flat: Row A = 0..N_A-1,
Row B = N_A..N_A+N_B-1. Each slot carries a human label ("A0", "B2").

Output: slots-cam04-20261124-tworow.json — read by analyze_slots.py
when the file contains "row_split_d" (old 1-D files without it keep
working unchanged).

Usage:
    .venv/bin/python scripts/calibrate_slots_tworow.py \
        test-clips/cam04-20261124-0902-1022.mkv --t-seconds 60 \
        --out slots-cam04-20261124-tworow.json
"""
import argparse
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from ultralytics import YOLO

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

BASE = Path(__file__).resolve().parent.parent
RAIL_START = np.array([1740.0, 1420.0])
RAIL_END = np.array([2040.0, 490.0])
RACK_MAIN = np.array([(1870, 380), (2100, 370), (1950, 1440), (1570, 1440)],
                     dtype=np.int32)
ROW_SPLIT_D = -25.0


def _scale_poly(poly, sx, sy):
    return (poly.astype(np.float64) * [sx, sy]).astype(np.int32)


def project_td(cx, cy, start, end):
    """Return (t, d): t = along-rail projection in [0,1], d = signed
    perpendicular distance (px) from the rail line."""
    p = np.array([cx, cy], dtype=np.float64)
    dvec = end - start
    dlen = float(np.linalg.norm(dvec))
    unit = dvec / dlen
    perp = np.array([-unit[1], unit[0]])
    rel = p - start
    t = float(np.dot(rel, unit) / dlen)
    d = float(np.dot(rel, perp))
    return t, d


def row_slots(ts, prefix, start_idx):
    """Slot boundaries = midpoints between adjacent centres (per row)."""
    bounds = [0.0]
    for a, b in zip(ts, ts[1:]):
        bounds.append((a + b) / 2.0)
    bounds.append(1.0)
    slots = []
    for i, t in enumerate(ts):
        slots.append({
            "slot": start_idx + i,
            "label": f"{prefix}{i}",
            "row": prefix,
            "centre_t": round(t, 4),
            "lo": round(bounds[i], 4),
            "hi": round(bounds[i + 1], 4),
        })
    return slots


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("--t-seconds", type=float, default=60.0)
    ap.add_argument("--out", default="slots-cam04-20261124-tworow.json")
    ap.add_argument("--conf", type=float, default=0.25)
    ap.add_argument("--row-split-d", type=float, default=ROW_SPLIT_D)
    args = ap.parse_args()

    vpath = Path(args.video)
    cap = cv2.VideoCapture(str(vpath))
    if not cap.isOpened():
        print(f"cannot open {vpath}", file=sys.stderr)
        sys.exit(1)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    vw = cap.get(cv2.CAP_PROP_FRAME_WIDTH)
    vh = cap.get(cv2.CAP_PROP_FRAME_HEIGHT)
    sx, sy = vw / 2560.0, vh / 1440.0
    rail_start = RAIL_START * [sx, sy]
    rail_end = RAIL_END * [sx, sy]
    rack_main = _scale_poly(RACK_MAIN, sx, sy)
    print(f"video {int(vw)}x{int(vh)} fps={fps:.2f} "
          f"rail {rail_start} -> {rail_end}", flush=True)

    fidx = int(args.t_seconds * fps)
    cap.set(cv2.CAP_PROP_POS_FRAMES, fidx)
    ok, frame = cap.read()
    cap.release()
    if not ok:
        print(f"cannot read frame at {args.t_seconds}s", file=sys.stderr)
        sys.exit(1)

    print("loading cam04cctv-v1...", flush=True)
    cctv = YOLO(str(BASE / "weights" / "cam04cctv-v1.onnx"))
    r1 = cctv.predict(frame, conf=args.conf, imgsz=960, verbose=False)[0]
    td = []
    for b in r1.boxes:
        if r1.names[int(b.cls.item())] != "dumbbell":
            continue
        x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        if cv2.pointPolygonTest(rack_main, (cx, cy), False) >= 0:
            t, d = project_td(cx, cy, rail_start, rail_end)
            td.append((t, d))
    print(f"main-rack dumbbells on frame t={args.t_seconds}s: {len(td)}",
          flush=True)
    if len(td) < 10:
        print("too few dumbbells for calibration — pick another timestamp",
              file=sys.stderr)
        sys.exit(1)

    row_a = sorted(t for t, d in td if d >= args.row_split_d)
    row_b = sorted(t for t, d in td if d < args.row_split_d)
    print(f"Row A (d >= {args.row_split_d}): {len(row_a)} dumbbells, "
          f"t {row_a[0]:.3f}..{row_a[-1]:.3f}", flush=True)
    print(f"Row B (d <  {args.row_split_d}): {len(row_b)} dumbbells, "
          f"t {row_b[0]:.3f}..{row_b[-1]:.3f}", flush=True)
    # sanity: no dumbbell in the gap band (should be empty by construction
    # of the split, but report the nearest d values to the split)
    ds = sorted(d for _, d in td)
    near = [d for d in ds if abs(d - args.row_split_d) < 25]
    print(f"d values within 25px of split: {near}", flush=True)

    slots_a = row_slots(row_a, "A", 0)
    slots_b = row_slots(row_b, "B", len(slots_a))
    slots = slots_a + slots_b
    out = {
        "video": str(vpath),
        "t_seconds": args.t_seconds,
        "frame_size": [int(vw), int(vh)],
        "rail_start": [float(rail_start[0]), float(rail_start[1])],
        "rail_end": [float(rail_end[0]), float(rail_end[1])],
        "row_split_d": float(args.row_split_d),
        "n_slots": len(slots),
        "n_row_a": len(slots_a),
        "n_row_b": len(slots_b),
        "slots": slots,
        "method": "two-row (t, d): row by signed perpendicular distance "
                  "from rail (d < split -> row B), slots per row by "
                  "midpoint boundaries on t",
    }
    Path(args.out).write_text(json.dumps(out, indent=2))
    print(f"calibrated {len(slots)} slots "
          f"({len(slots_a)} A + {len(slots_b)} B) -> {args.out}", flush=True)


if __name__ == "__main__":
    main()
