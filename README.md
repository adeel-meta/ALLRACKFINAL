# ALL Rack — AI-Powered Gym Compliance & Reward Platform

**Client:** Blitz Mobile Apps — Leonardo Barreto & Daruco Pacouloute
**Contract:** SOW v1.0, 2026-10-02
**Scope:** ONE camera — **CAM 04 (dumbbell rack view)**, 192.168.2.247
**Current runtime:** [deployment, recovery and verification](docs/RUNTIME.md). The older prototype history below is retained as research context.

**Historical status · 7 Dec 2026.** The local console runs the carrying-based Lab prototype. Production CAM 04 acceptance is open.

**Correction · 7 Dec 2026.** The old eight-event claim was wrong (slots 17/19/21/23 at 28–29s, returns at 40/48/69s, 32 → 28 → 32). The six-event rail replay contains visually false returns. The grey-cap man picks up one pair of dumbbells around 26–28s and has both at 28.013s. He passes the pair to the seated man, who still holds or presses them at 40.007s, 48.001s and 69.007s. The footage shows one pair pickup and zero re-racks through that window. Exact physical slots are unknown. Adjudicated scores are {}.
## 1. What this is

A computer-vision system that watches the dumbbell rack and scores gym members on re-racking:

- A dumbbell taken from the rack must be **returned within 5 minutes** (grace = 300 s) or the taker scores **−1**.
- **Returned → +1, to whoever re-racks it** (the taker or anyone else, no time limit). **Not returned in time → −1** to the person who took it.
- If attribution is unreliable, the event is **INCONCLUSIVE** — never an automatic demerit (SOW §12: acceptance is **event-level**, not detector accuracy).

## 2. Pipeline

```
Detect → State → Transition / Restoration → Person Attribution → Event → Rule / Score
```

**The current Lab proposes events from carrying transitions near the rack.** The Python rail and 2-D results referenced below are historical prototypes. See the acceptance status in [the master review](verification/master-review/REPORT.md).

1. **Detect** — CAM 04 equipment detections and YOLOv8n person boxes feed the Lab's motion and appearance tracker. The separate Python 2-D path uses BoT-SORT + ReID.
2. **State** — 32 calibrated physical boxes represent rack occupancy. Visible absence advances the 10s EMPTY buffer, unknown observations pause it, and occupancy resets it.
3. **Transition / Restoration** — carrying START near the rack proposes a TAKE. Carrying STOP with visible rack placement proposes a RETURN.
4. **Person Attribution** — carrying uses a detected dumbbell centre inside a person box. Overlapping owners require review.
5. **Event** — slot evidence can label the event. Slot IDs can be unknown. The operator verifies the clip and member before points enter that member's standing.
6. **Rule / Score** — `identity/scoring.py`: RETURN = **+1** to whoever re-racks it (the returner, not the taker; no time limit, even after MISSING); **MISSING = −1** to the taker when the 300 s grace expires (`GRACE_SECONDS = 300`).

## 3. The rack is a fixed ROI, never a YOLO class

Native 2560×1440 coordinates in `scripts/analyze_segment.py`:

- `RACK_MAIN` — the long dumbbell rack on the right wall.
- `RACK_CENTER` — the centre barbell/EZ-curl rack. (Measured 29 Nov: the 32-count baseline lives **entirely on the main rack**; the centre rack contributes 0 dumbbells — its bars are not counted.)
- **Mirror fix (29 Nov):** the left-wall mirror reflects people and YOLO tracked the reflections as extra persons (mean 6.5 persons/frame in a quiet window, max 12). Person tracks whose centre falls in the mirror polygon are now excluded, and person confidence was raised 0.25 → 0.4. Verified: mean **5.88 → 3.79 (−36%)**, max 11 → 7, no real person lost.

**A new camera angle always needs the polygons redrawn.** Small angle change = polygons + verify the 32 baseline, no retrain. Large change = fine-tune on ~100–200 new-angle frames added to the existing 405.

## 4. Models

| Model | File | Role |
|---|---|---|
| cam04cctv-v1 | `weights/cam04cctv-v1.onnx` (+ `.pt` checkpoint) | Rack dumbbell count. Retrained 26 Nov on CCTV: **405 CVAT frames, 15,878 boxes, val mAP50 0.982** (Kaggle YOLO26m, best epoch 144). All 4 classes fire. |
| dumbbell-v3 | `weights/dumbbell-v3.onnx` | Carried-dumbbell detection (v1 missed in-hand dumbbells; v3 sees them). |
| yolov8n | `yolov8n.pt` | Person detection for tracking. |
| yolo26n-reid | `yolo26n-reid.onnx` | BoT-SORT ReID embeddings (see `identity/botsort_reid.yaml`). |

**Face re-ID is NOT the attribution key.** Design is BoT-SORT appearance ReID + entry check-in (`identity/checkin.py`). Face models in `models/` are experimental only.

Note: `weights/barbell-v1.*` and `weights/plates-v1.*` were trained but are **not used by the current pipeline** and are not shipped in this package.

## 5. How to run

### 5.1 Analyse a segment — per-slot (the scoring pipeline, use this)

```bash
cd all-rack
# create the venv first: python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
# 1. Calibrate the 32 slots once from a full-rack frame:
.venv/bin/python scripts/calibrate_slots.py "<video>" \
  --t-seconds 10 --out runs/<name>/slots.json
# 2. Run the per-slot analysis:
.venv/bin/python scripts/analyze_slots.py "<video>" \
  --slots runs/<name>/slots.json \
  --start-min 0 --end-min 3.77 \
  --process-every 30 --hold-seconds 10 \
  --grace-seconds 300 --carry-window 5 --carry-hold-seconds 3 \
  --out-dir runs/<name> --render-dir runs/<name>/frames
```

Outputs: `per_frame.csv` (saved incrementally — a VM restart loses nothing already processed) and `events.json` (confirmed slot events with slot numbers, unconfirmed noise, scores). Rendered frames in `frames/` stitch into an H.264 annotated video with `ffmpeg -framerate 5 -i frames/f%05d.jpg -c:v libx264 -pix_fmt yuv420p -movflags +faststart`.

### 5.2 Total-count analysis (diagnostic only — do not use for scoring)

`scripts/analyze_segment.py` is the old total-count pipeline (same flags as §5.1 minus `--slots`). It is kept for diagnostics and for the total-count funnel. **It cannot score on footage where the total stays pinned** (see §6, test.webm) — use per-slot (§5.1) for events.

### 5.2 Operator Console (integrated app)

Run the local Operator Console with `bash start-console.sh` at `http://localhost:8000`. The launcher starts the native inference service on loopback port 8001. The Lab accepts local test footage. Events saved from the Lab enter PostgreSQL and appear as proposals for operator review.

Enable Face enrollment and Recognize across visits when adding a member, and save their front, left, and right portraits. Existing members can add or retake portraits and manage recognition from their profile in Add Member. Evaluation can suggest the same permanent member for different video track IDs using independently matched faces near each rack interaction. A missing re-rack uses the original pickup actor. A return uses the person placing the weight. The Event Log requires member and video verification before applying points. Small, obstructed, or ambiguous faces can leave the member unidentified.

Portrait matching runs in the Python service. It reads `console-export/data/member-photos` by default. If you use a custom console data directory, set `ALLRACK_PORTRAIT_DIR` on the Python service to that installation's `member-photos` directory.

### 5.3 Demo videos (in `outputs/`)

- Main demo: `outputs/cam04-v1-demo/allrack-cam04-v1-all-classes-demo-4fps-h264.mp4` (4 fps re-render, 60.25 s, H.264).
- ReID tracking video: `outputs/reid/` (56 s, H.264).
- Demo order: 4 fps video → ReID tracking video → scoring. Rundown: `demo-rundown-friday.md`.

## 6. Verified results (29–30 Nov 2026)

| Test | Result |
|---|---|
| Full 6-min re-run, 20–26 min, new carrying logic (29 Nov) | **0 confirmed events.** 23:12 RETURN never a level change (10 s hold filtered ~2 s flicker); 25:36 TAKE had no carrying change within ±5 s. Logic verified working end-to-end. |
| Mirror-fix verification, 25–26 min (29 Nov) | Persons mean 5.88 → 3.79, max 11 → 7; bench man still tracked; events unchanged (0 confirmed). |
| Peak-hours test, 19:30–20:00, 3 Nov (29–30 Nov) | **0 confirmed events in the busiest 30 min.** Raw rack count swings 28–32 at peak (vs 31–32 quiet); carrying signal is flickery 1–5 sample bursts. Conclusion: more footage with the same pipeline is not the next step — per-slot occupancy is. |
| test.webm (3:46, 1680×1050), total-count, grace 300s (30 Nov) | **0 events. Rack count pinned at 36/36 in all 214 frames** (32 dumbbells + 4 barbells). Persons 1–7, carrying in 86/214 frames — people ARE taking dumbbells, but the total never drops (the model swaps one detection for another). Total counting is broken on this footage. **Also found:** the video is 1680×1050, not 2560×1440 — rack/mirror polygons must be scaled to the video resolution (now automatic in both scripts), or the count collapses to 6. |
| test.webm, historical rail replay (30 Nov) | Stored 6 events and proposed +2/+1. The 7 Dec footage review disproved the reported returns. See the correction above. |

## 7. Honest gaps (known, not hidden)

- **Test clip acceptance remains open.** Stored rail scores were withdrawn after frame review. Lab v1 misses the held pair at the pickup.
- **Person count** is fixed by the mirror fix above, but a small residual inflation may remain (max 7 in one verified frame).
- **Demo scoreboard names (Ahmed +1, Bilal −1) are placeholders**, not real people.
- **Centre-rack barbells are not tracked** (0 dumbbells there); tracking them needs the `barbell` class and is a scope question for the client.
- Demo feedback from 27 Nov is still awaited.

## 8. File map

```
all-rack/
├── README.md                        ← this file (project definition)
├── PROJECT_PLAN.md / REPORT.md      ← original plan & report
├── demo-rundown-friday.md           ← demo order & script (Fri 27 Nov)
├── per-slot-occupancy-design.md     ← per-slot design (pending implementation)
├── scripts/
│   ├── analyze_slots.py             ← per-slot scoring analysis (THE pipeline, use this)
│   ├── calibrate_slots.py           ← one-time 32-slot rail calibration from a full-rack frame
│   ├── analyze_segment.py           ← total-count analysis (diagnostic only, see §5.2)
│   └── ...                          ← training / tracking / review helpers
├── identity/
│   ├── scoring.py                   ← +1 / −1 rules, GRACE_SECONDS = 300
│   ├── checkin.py                   ← entry check-in (attribution)
│   └── botsort_reid.yaml            ← BoT-SORT + ReID tracker config
├── backend/                         ← FastAPI backend for the Operator Console
├── weights/                         ← model weights (see §4)
├── models/                          ← person / face / ReID model files
├── cctv-train/RESUME.md             ← retrain log (405 frames, mAP50 0.982)
├── runs/                            ← analysis evidence (per_frame.csv, events.json)
├── outputs/                         ← demo videos (main + ReID)
├── data/ / docs/ / training_pack/   ← supporting data & training pack
└── kaggle / review_dataset.py       ← training helpers
```

**Not in this package (excluded deliberately):** the Python venv (`.venv`, recreate it), `wheel-cache`, `__pycache__`, the 1.7 GB CCTV training data (`cctv-train/` bulk — log kept as `RESUME.md`), the 505 MB test clips (`test-clips/`), and the unused `barbell-v1` / `plates-v1` weights. Raw CCTV footage is not included — it stays with the source (Shuraim).

See [workspace storage and archive restore](docs/workspace-storage.md) for the
daily development checkout and storage for older results.

## 9. Key rules (do not change without the client)

- **Scope is ONE camera (CAM 04).** Other cameras (03, 05, 11, 12, 14) need client approval + footage + new polygons.
- **+1 / −1, 300 s (5 min) grace; +1 to whoever re-racks, no time limit** — user rule 30 Nov 2026 (was 120 s grace, +1 within grace only, 27 Nov 2026).
- **An event confirms only with a carrying change within ±5 s.** Unconfirmed = noise, never scored.
- **INCONCLUSIVE, never an auto demerit,** when attribution is unreliable.
- **'1–2 slots empty = non-compliant' is REJECTED** (SOW §5.5 grace applies; Cam 3 draft needs client confirmation).

## Console database: PostgreSQL

The console uses the `operator_console` schema in local PostgreSQL database
`allrack` (PC cluster 16/main, port 5433). SQLite is retained only as a migration
source/backup. A missing or unreachable PostgreSQL database stops startup; it
never falls back to a separate SQLite store.

Set `DATABASE_URL=postgresql://USER:PASSWORD@127.0.0.1:5433/allrack` in
`console-build/.env` for the source launcher and `console-export/.env` for the
portable launcher. These files are ignored by Git; keep permissions at `0600`.
Use a URL-encoded password. The migration helper also reads `console-build/.env`.

For an existing SQLite console, stop its server before the final migration:

```bash
python3 scripts/allrack-postgres.py stage --check
python3 scripts/allrack-postgres.py stage
python3 scripts/allrack-postgres.py verify
bash start-console.sh
```

`stage` makes a consistent SQLite backup beside `console.db`, creates the six
tables in one PostgreSQL transaction, preserves IDs, timestamps, numeric values
and booleans, advances identity sequences, and checks every source field/row
before commit. Repeating it succeeds without changes only if the source still
matches; it refuses to overwrite divergent existing data. `verify` is for the
cutover snapshot: new edits in PostgreSQL will naturally differ from SQLite.

```bash
(umask 077 && set -C && python3 scripts/allrack-postgres.py dump > allrack-console.dump)
python3 scripts/allrack-postgres.py restore allrack-console.dump
```

Restore into a fresh target schema. Back up `console-export/data/clips/` and
`console-export/data/member-photos/` separately; media files are not in Postgres.
For Docker, pass a `DATABASE_URL` reachable from the frontend container (for the
optional `postgres` compose service use hostname `postgres`, port `5432`).

Settings saves grace, hold, count capacity, confidence and LED misses display.
Evaluation uses those saved values and sends them to Python; opening a page or
restarting does not rewrite grace. Physical calibration remains 32 slots and
empty-slot evidence still requires at least ten seconds. Attribution/no-score
safety policies and +1/−1 scoring remain fixed. Unimplemented digest, retention,
export and notification automations are labelled unavailable in Settings.
