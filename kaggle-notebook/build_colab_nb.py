#!/usr/bin/env python3
"""Build allrack-colab-gpu.ipynb — ALL Rack 2-D pipeline on Colab (free T4 GPU).

Mirrors the Kaggle v4 notebook (same flags, same layout), adapted for
Google Drive as the file source instead of a Kaggle dataset mount.
"""
import json

NB = {
    "nbformat": 4,
    "nbformat_minor": 0,
    "metadata": {
        "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
        "language_info": {"name": "python", "version": "3.10.0"},
        "accelerator": "GPU",
        "colab": {"gpuType": "T4", "provenance": []},
    },
    "cells": [],
}


def md(source):
    NB["cells"].append({"cell_type": "markdown", "metadata": {}, "source": source.splitlines(keepends=True)})


def code(source):
    NB["cells"].append({"cell_type": "code", "execution_count": None, "metadata": {}, "outputs": [], "source": source.splitlines(keepends=True)})


md("""# ALL Rack — per-slot analysis on Colab GPU (CAM 04)

**Default run: Nov-24 video, 27.25–35 min segment, 2-D box slots**
(`scripts/analyze_slots_2dbox.py`, 31 calibrated boxes). The segment is
`seg-27p25-35m.mkv` (27:15–35:00 of the Nov-24 CAM 04 video). This is the
segment where the slot-24 (B6) take at ~27:30 was missed by the pre-fix
pipeline (0 events) — the current pipeline should make it a TAKE event
(and a −1 MISSING at grace expiry, since the dumbbell was never returned).
Event times are segment-relative; add 1635 s for the absolute video time
(the results cell does this and prints both).

**Scoring is unchanged:** grace 300 s, hold 10 s, carry window 5 s.
Person conf 0.25 / carrying v3 conf 0.50 (current pipeline version).

**How to run:**
1. **Runtime → Change runtime type → Hardware accelerator → T4 GPU** → Save.
   (If Colab says no GPU is available, try again later — free GPU is shared.)
2. **Runtime → Run all.** The first cell mounts your Google Drive — click the
   link it shows, sign in, paste the code. Then it runs hands-free.
3. Files come from the Drive folder **ALL-Rack-Colab** (video, weights,
   script, slots, tracker config). No manual edits needed.

No credentials or API keys are in this notebook.
""")

code("""import os
TARGET = "nov24"   # "nov24" (27.25-35 min, 2-D boxes). test.webm is a commented alternative in the run cell.
os.environ["TARGET"] = TARGET

import torch
print("cuda available:", torch.cuda.is_available())
if torch.cuda.is_available():
    print("GPU:", torch.cuda.get_device_name(0))
    print("device count:", torch.cuda.device_count())
else:
    print("NO GPU — set Runtime > Change runtime type > Hardware accelerator > T4 GPU, then re-run.")
print("TARGET:", TARGET)
""")

code("""!pip install -q ultralytics opencv-python-headless
print("deps installed")
import ultralytics, cv2
print("ultralytics", ultralytics.__version__, "| cv2", cv2.__version__)
""")

code("""from google.colab import drive
drive.mount('/content/drive')
import os, shutil, pathlib

SRC = pathlib.Path('/content/drive/MyDrive/ALL-Rack-Colab')
W = pathlib.Path('/content/allrack')
(W / 'scripts').mkdir(parents=True, exist_ok=True)
(W / 'weights').mkdir(parents=True, exist_ok=True)
(W / 'identity').mkdir(parents=True, exist_ok=True)

# Files expected in the Drive folder (uploaded from the VM; sizes verified there).
NEED = {
    'seg-27p25-35m.mkv': W / 'seg-27p25-35m.mkv',
    'slots-cam04-20261124-2dbox.json': W / 'slots-cam04-20261124-2dbox.json',
    'yolov8n.pt': W / 'yolov8n.pt',
    'analyze_slots_2dbox.py': W / 'scripts' / 'analyze_slots_2dbox.py',
    'cam04cctv-v1.onnx': W / 'weights' / 'cam04cctv-v1.onnx',
    'dumbbell-v3.onnx': W / 'weights' / 'dumbbell-v3.onnx',
    'botsort_reid.yaml': W / 'identity' / 'botsort_reid.yaml',
    'scoring.py': W / 'identity' / 'scoring.py',
    'yolo26n-reid.onnx': W / 'identity' / 'yolo26n-reid.onnx',
}
missing = []
for name, dst in NEED.items():
    src = SRC / name
    if not src.exists():
        missing.append(name)
        print('MISSING in Drive folder:', name)
        continue
    shutil.copy2(src, dst)
    print(f'{name}: {dst.stat().st_size:,} bytes -> {dst}')

# ReID model: also place a copy at the working root (ultralytics looks for it by name).
shutil.copy2(W / 'identity' / 'yolo26n-reid.onnx', W / 'yolo26n-reid.onnx')
print()
if missing:
    raise SystemExit('Missing files in Drive folder ALL-Rack-Colab: ' + ', '.join(missing))
print('== working tree ==')
for p in sorted(W.rglob('*')):
    if p.is_file():
        print(' ', p, f'{p.stat().st_size:,} bytes')
""")

code("""%%bash
set -e
cd /content/allrack
TARGET="${TARGET:-nov24}"
echo "TARGET=$TARGET"
START_TS=$(date +%s)
if [ "$TARGET" = "nov24" ]; then
  python scripts/analyze_slots_2dbox.py seg-27p25-35m.mkv \\
    --slots slots-cam04-20261124-2dbox.json \\
    --start-min 0 --end-min 7.75 \\
    --process-every 30 --hold-seconds 10 --grace-seconds 300 \\
    --out-dir outputs/nov24-27p25-35m-2dbox \\
    --render-dir outputs/nov24-27p25-35m-2dbox/frames
  OUT=outputs/nov24-27p25-35m-2dbox
# --- test.webm alternative (commented out): needs test.webm + slots-test-webm.json
# --- + scripts/analyze_slots.py uploaded to the Drive folder, then set TARGET="testwebm".
# else
#   python scripts/analyze_slots.py test.webm \\
#     --slots slots-test-webm.json \\
#     --start-min 0 --end-min 3.77 \\
#     --process-every 30 --hold-seconds 10 --grace-seconds 300 \\
#     --out-dir outputs/test-webm-g300
#   OUT=outputs/test-webm-g300
fi
END_TS=$(date +%s)
echo "RUN_SECONDS=$((END_TS-START_TS))" | tee "$OUT/run_seconds.txt"
echo "run took $((END_TS-START_TS))s"
# Marked-video sample (Nov-24 only): timelapse 5 fps, 720p, H.264.
if [ "$TARGET" = "nov24" ] && [ -d "$OUT/frames" ]; then
  if command -v ffmpeg >/dev/null 2>&1; then
    ffmpeg -y -loglevel error -framerate 5 -i "$OUT/frames/f%05d.jpg" \\
      -vf scale=1280:720 -c:v libx264 -pix_fmt yuv420p -movflags +faststart \\
      "$OUT/marked-27p25-35m-2dbox.mp4"
    ls -la "$OUT/marked-27p25-35m-2dbox.mp4"
  else
    echo "ffmpeg not available — skipping marked video"
  fi
fi
""")

code("""import json, os, pathlib
target = os.environ.get("TARGET", "nov24")
out = pathlib.Path("/content/allrack/outputs/nov24-27p25-35m-2dbox")
s = json.loads((out / "events.json").read_text())

print("TARGET:", target)
print("clip:", s.get("clip"))
print("segment_min:", s.get("segment_min"))
print("method:", s.get("method"))
print("person_conf:", s.get("person_conf"), "| v3_carry_conf:", s.get("v3_carry_conf"))
print("run_seconds:", (out / "run_seconds.txt").read_text().strip()
      if (out / "run_seconds.txt").exists() else "n/a")
print("sampled_frames:", s.get("sampled_frames"))
print()
print("events_detected:", s.get("events_detected"))
print("scores:", s.get("scores"))
print("slot_occupancy:", s.get("slot_occupancy"))
print()
print("--- confirmed events (t = segment-relative; t_abs = +1635s = absolute video time) ---")
SEG_OFFSET = 1635.0  # segment starts at 27:15 in the original video
for e in s.get("events", []):
    print({**e, "t_abs": round(e["t"] + SEG_OFFSET, 1)})
print()
print("--- applied scoring events (+1 RETURN / -1 MISSING) ---")
for e in s.get("applied_scoring_events", []):
    print(e)
print()
print("--- pending takes (segment ended before return/grace) ---")
for e in s.get("pending_takes", []):
    print({**e, "t_abs": round(e["t"] + SEG_OFFSET, 1)})
print()
print("--- inconclusive (not scored) ---")
for e in s.get("inconclusive", []):
    print(e)
print()
print("--- output files ---")
for p in sorted(out.rglob("*")):
    print(" ", p)
print()
print("--- per_frame.csv (first 5 / last 5) ---")
import pandas as pd
df = pd.read_csv(out / "per_frame.csv")
print(df.head(5).to_string(index=False))
print(df.tail(5).to_string(index=False))
print()
if target == "nov24":
    print("Nov-24 27.25-35 min: the red woman's TAKE at ~27:39 (t_abs ~1659 s)")
    print("should appear (track 28.0, slot excluded/unknown, at_rack=true),")
    print("with a -1 MISSING at grace expiry (~32:39) since the dumbbell")
    print("was never returned. Pre-fix pipeline gave 0 events here.")
""")

out_path = "/home/hatch/workspace/all-rack/kaggle-notebook/allrack-colab-gpu.ipynb"
with open(out_path, "w") as f:
    json.dump(NB, f, indent=1)
print("wrote", out_path, "cells:", len(NB["cells"]))
# Validate: reload + check JSON parses and code cells compile.
nb = json.load(open(out_path))
for i, c in enumerate(nb["cells"]):
    if c["cell_type"] == "code":
        src = "".join(c["source"])
        if src.startswith("%%"):
            continue  # shell-magic cell (bash) — not Python, skip compile check
        lines = [ln for ln in src.splitlines() if not ln.startswith("!") and not ln.startswith("%")]
        compile("\n".join(lines), f"cell {i}", "exec")
print("validated: JSON parses, all code cells compile, cells:", len(nb["cells"]))
