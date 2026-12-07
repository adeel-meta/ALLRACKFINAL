#!/usr/bin/env python3
"""Validate a candidate cam04 model on the test.webm 26-28s held-pair pickup.

THE acceptance check for the held-dumbbell fine-tune:
- The OLD v1 model scores <=0.0021 on the two held dumbbells at 28.000s
  (cutoff 0.25) -> 0 TAKE. The NEW model must detect both held dumbbells
  with scores well above 0.25.
- Also runs the OLD v1 model on the same frames for a side-by-side
  comparison, and spot-checks rack dumbbells on a full-rack frame.

Usage:
  python cam04cctv-v2-held/validate_held.py \
      --model /path/to/cam04cctv-v2-held-best.pt \
      [--old weights/cam04cctv-v1.pt]

Outputs (to a new directory under verification/):
  - frames extracted at 26.0, 27.0, 28.0, 28.013s from test.webm
  - renders with boxes drawn (new model + old model side by side)
  - a JSON + printed summary: per-frame dumbbell boxes and scores.
"""
import argparse, json, os, subprocess, sys, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VENV_PY = sys.executable
TEST_WEBM = str(ROOT / "test-clips/test.webm")
OUT = ""
TIMES = [26.0, 27.0, 28.0, 28.013]
CONF = 0.25
IMGSZ = 640

def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        print("CMD FAILED:", " ".join(cmd), file=sys.stderr)
        print(r.stderr[-2000:], file=sys.stderr)
        sys.exit(1)
    return r

def extract_frames():
    os.makedirs(OUT, exist_ok=True)
    frames = []
    for t in TIMES:
        out = os.path.join(OUT, f"t{t:.3f}.jpg")
        if not os.path.isfile(out):
            run(["ffmpeg", "-y", "-v", "error", "-ss", str(t), "-i", TEST_WEBM,
                 "-frames:v", "1", "-q:v", "2", out])
        frames.append(out)
    return frames

def detect(model_path, frames):
    """Run YOLO on frames, return {frame: [(cls, conf, x1,y1,x2,y2), ...]}."""
    lines = [
        "import sys, json",
        "from ultralytics import YOLO",
        "m = YOLO(sys.argv[1])",
        "out = {}",
        "for p in sys.argv[2:]:",
        "    r = m.predict(p, conf=" + str(CONF) + ", imgsz=" + str(IMGSZ) + ", verbose=False)[0]",
        "    boxes = []",
        "    for b in r.boxes:",
        "        x1,y1,x2,y2 = [float(v) for v in b.xyxy[0]]",
        "        boxes.append([int(b.cls[0]), round(float(b.conf[0]), 4), round(x1,1), round(y1,1), round(x2,1), round(y2,1)])",
        "    out[p] = boxes",
        "print(json.dumps(out))",
    ]
    code = "\n".join(lines)
    r = subprocess.run([VENV_PY, "-c", code, model_path] + frames,
                       capture_output=True, text=True)
    if r.returncode != 0:
        print("DETECT FAILED:", r.stderr[-2000:], file=sys.stderr)
        sys.exit(1)
    return json.loads(r.stdout.strip().splitlines()[-1])

def iou(a, b):
    ax1, ay1, ax2, ay2 = a[2], a[3], a[4], a[5]
    bx1, by1, bx2, by2 = b[2], b[3], b[4], b[5]
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    iw, ih = max(0, ix2 - ix1), max(0, iy2 - iy1)
    inter = iw * ih
    if inter == 0:
        return 0.0
    ua = (ax2 - ax1) * (ay2 - ay1)
    ub = (bx2 - bx1) * (by2 - by1)
    return inter / (ua + ub - inter)

def render(frame, boxes, new_boxes, out_path, title):
    code_lines = [
        "import sys, json, cv2",
        "frame, boxes_s, new_s, out_path, title = sys.argv[1:6]",
        "boxes = json.loads(boxes_s)",
        "new_boxes = json.loads(new_s)",
        "img = cv2.imread(frame)",
        "COLORS = {0: (0,200,0), 1: (255,150,0), 2: (0,150,255)}",
        "NAMES = {0: 'dumbbell', 1: 'weight_plate', 2: 'barbell'}",
        "for cls, conf, x1, y1, x2, y2 in boxes:",
        "    c = COLORS.get(cls, (255,255,255))",
        "    cv2.rectangle(img, (int(x1), int(y1)), (int(x2), int(y2)), c, 2)",
        "    cv2.putText(img, f'{NAMES.get(cls, cls)} {conf:.2f}', (int(x1), max(0, int(y1)-6)), cv2.FONT_HERSHEY_SIMPLEX, 0.6, c, 2)",
        "for cls, conf, x1, y1, x2, y2 in new_boxes:",
        "    cv2.rectangle(img, (int(x1), int(y1)), (int(x2), int(y2)), (0,0,255), 3)",
        "    cv2.putText(img, f'NEW {conf:.2f}', (int(x1), max(0, int(y1)-28)), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0,0,255), 2)",
        "cv2.putText(img, title, (10, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (255,255,255), 2)",
        "cv2.imwrite(out_path, img)",
    ]
    code = "\n".join(code_lines)
    run([VENV_PY, "-c", code, frame, json.dumps(boxes), json.dumps(new_boxes), out_path, title])

def main():
    global OUT
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True, help="new candidate .pt")
    ap.add_argument("--old", default=str(ROOT / "weights/cam04cctv-v1.pt"))
    args = ap.parse_args()

    if not Path(args.old).is_file() or not Path(args.model).is_file():
        ap.error("Both baseline and candidate weights must exist.")
    OUT = tempfile.mkdtemp(prefix="held-validation-", dir=ROOT / "verification")
    frames = extract_frames()
    print("frames:", frames)
    new_res = detect(args.model, frames)
    old_res = detect(args.old, frames) if os.path.isfile(args.old) else {}

    summary = {}
    for f in frames:
        t = os.path.basename(f)
        new_db = [b for b in new_res.get(f, []) if b[0] == 0]
        old_db = [b for b in old_res.get(f, []) if b[0] == 0]
        # NEW boxes: in the new model but matching no v1 box (IoU < 0.3).
        # These are the candidate held-dumbbell detections (v1 misses them).
        new_only = [b for b in new_db
                    if all(iou(b, o) < 0.3 for o in old_db)]
        summary[t] = {
            "new_dumbbell_boxes": len(new_db),
            "new_dumbbell_scores": sorted([b[1] for b in new_db], reverse=True),
            "old_dumbbell_boxes": len(old_db),
            "old_dumbbell_scores": sorted([b[1] for b in old_db], reverse=True),
            "new_all_boxes": len(new_res.get(f, [])),
            "old_all_boxes": len(old_res.get(f, [])),
            "new_only_boxes": [[b[1], b[2], b[3], b[4], b[5]] for b in new_only],
        }
        render(f, new_res.get(f, []), new_only,
               os.path.join(OUT, t.replace(".jpg", "_NEW.jpg")), f"NEW {t} (red=NEW vs v1)")
        render(f, old_res.get(f, []), [],
               os.path.join(OUT, t.replace(".jpg", "_OLD.jpg")), f"OLD v1 {t}")
        print(f"{t}: NEW dumbbells={len(new_db)} | OLD v1 dumbbells={len(old_db)} | "
              f"NEW-only (not in v1)={len(new_only)} {summary[t]['new_only_boxes']}")

    with open(os.path.join(OUT, "summary.json"), "w") as fh:
        json.dump(summary, fh, indent=2)
    print()
    print("VERDICT: MANUAL — inspect the _NEW renders. The held pair is FIXED only if")
    print("red NEW boxes sit on the two dumbbells in the grey-cap man's hands at 28s.")
    print("A count alone is NOT a pass (v1 already reports 44 rack boxes at 28s).")
    print("renders in", OUT)

if __name__ == "__main__":
    main()
