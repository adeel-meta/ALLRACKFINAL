# ALL Rack — Kaggle GPU run guide

## v4 status (2026-12-03 ~13:30 UTC / 18:30 PKT) — kernel QUEUED, not yet run
- **Kernel v4 pushed** (GPU T4 x2, internet on): https://www.kaggle.com/code/adeelumer123/all-rack-per-slot-analysis-gpu — status **QUEUED** for ~32 min (T4 queue slow). It has NOT started; no output yet. Check with `./kaggle kernels status adeelumer123/all-rack-per-slot-analysis-gpu`, then `./kaggle kernels output adeelumer123/all-rack-per-slot-analysis-gpu -p <dir>` once it finishes.
- **Root cause of v3 ERROR (fixed in v4):** the kernel had NO dataset attached on Kaggle's side (API showed `datasetDataSources: []`), so `/kaggle/input/allrack-cam04-test-webm` did not exist and the setup cell's `ls` (with `set -e`) died. The `place_dir` logic itself was fine. v4's setup cell auto-discovers the mount under `/kaggle/input/` and falls back to downloading the dataset via the Kaggle API if the mount is absent.
- **Datasets:** (1) `adeelumer123/allrack-cam04-test-webm` v2 (334 MB) — now also contains `scripts/analyze_slots_2dbox.py` + `slots-cam04-20261124-2dbox.json`. (2) NEW `adeelumer123/allrack-cam04-nov24-video` (208 MB) — contains ONLY the 27.25–35 min segment `seg-27p25-35m.mkv` (MD5 `73159ac58d5a780126f610a958a218d2`, verified after upload). The full 2.1 GB video could NOT be uploaded: the CLI upload kept retrying chunks (3.22 GB sent for a 2.15 GB file, never finished after 17 min) — flaky connection. The segment is all the default test needs; the full video can be added later if the connection improves.
- **Default run (v4):** Nov-24 segment `seg-27p25-35m.mkv`, `--start-min 0 --end-min 7.75`, 2-D boxes. Event times are segment-relative; the results cell adds 1635 s for absolute video time. Expected: the slot-24 (B6) take at ~27:30 should appear as a TAKE (pre-fix pipeline gave 0 events here). **Pipeline version in v4:** the current `analyze_slots_2dbox.py` already has `person_conf 0.25`, `v3_carry_conf 0.50` and the holder link — if the pipeline-fix agent delivers further changes, swap them in via a dataset-1 version bump (`./kaggle datasets version -p ~/workspace/all-rack/kaggle-dataset -r zip -m "..."`) and re-push the kernel.
- **test.webm path still works:** set `TARGET = "testwebm"` in cell 1 for a historical rail replay. The footage correction below supersedes the earlier acceptance target.

Notebook: **ALL Rack per-slot analysis (GPU)**
https://www.kaggle.com/code/adeelumer123/all-rack-per-slot-analysis-gpu

Dataset (attached automatically): **ALL Rack CAM04 test.webm + models**
https://www.kaggle.com/datasets/adeelumer123/allrack-cam04-test-webm

## What it does

Runs the exact Python per-slot pipeline from `scripts/analyze_slots.py`
on `test.webm` (3:46, CAM 04 dumbbell rack) on a Kaggle **GPU** — the
same run that takes ~7 min on the local PC (i5, no GPU) and crawls in
the browser Live Lab.

Scoring is unchanged: grace **300s**, hold **10s**, carry window **5s**,
rack conf 0.25 / person conf 0.4. Nothing in the script was modified.

**Correction · 7 Dec 2026.** The old eight-event claim was wrong (slots 17/19/21/23 at 28–29s, returns at 40/48/69s, 32 → 28 → 32). The six-event rail replay contains visually false returns. The grey-cap man picks up one pair of dumbbells around 26–28s and has both at 28.013s. He passes the pair to the seated man, who still holds or presses them at 40.007s, 48.001s and 69.007s. The footage shows one pair pickup and zero re-racks through that window. Exact physical slots are unknown. Adjudicated scores are {}.

## How to run

1. Open the notebook link above (sign in to Kaggle as `adeelumer123`
   if asked).
2. Check the accelerator (right-hand panel → **Settings**):
   **Accelerator = GPU T4** (it is already set to GPU in the notebook
   metadata — if it shows "None", change it to GPU T4 before running).
   Internet must be ON (also already set) — the run downloads
   `yolov8n.pt` (~6 MB) automatically.
3. **Run all cells**: top menu → *Run* → *Run All* (or Shift+Enter
   cell by cell). No manual edits needed.
4. Wait for the run cell to finish. On GPU it takes a few minutes
   (the two `.onnx` rack/carrying models run on CPU inside the
   notebook, the person tracker runs on GPU).
5. The last cell prints the result: `events_detected`, the events
   list, `scores` (+1 RETURN / −1 MISSING), `slot_occupancy`, and a
   head/tail of `per_frame.csv`.

## Where the outputs are

The run writes into the notebook's working directory:

- `outputs/test-webm-g300/events.json` — full summary (events,
  applied scoring events, inconclusive, scores, slot occupancy)
- `outputs/test-webm-g300/per_frame.csv` — one row per sampled frame
  (t, occupied_slots, persons, carrying)

To download them: in the notebook, right panel → **Output** →
download `events.json` / `per_frame.csv` (or use
*File → Download* / the "Download all" option). You can also re-run
the notebook any time — the dataset stays attached.

## If the run fails

- **"NO GPU" in cell 1:** the accelerator is None. Set it to GPU T4
  (Settings panel) and re-run.
- **Dataset file missing (cell 4 errors):** the dataset is attached
  via `dataset_sources` in the notebook metadata; check the right
  panel → **Input** shows `allrack-cam04-test-webm`. If it is empty,
  re-attach it (Add Input → search the dataset name).
- **`yolov8n.pt` download fails:** internet must be ON (Settings).
- **A cell times out:** re-run just that cell; the script checkpoints
  `events.json` every 50 samples, so partial progress is kept.

## Re-pushing an updated notebook (from the VM)

```bash
cd ~/workspace/all-rack
./kaggle kernels push -p ~/workspace/all-rack/kaggle-notebook
```

## Files in this folder

- `allrack-per-slot-gpu.ipynb` — the notebook (6 cells)
- `kernel-metadata.json` — Kaggle metadata (GPU on, internet on,
  dataset attached, public)
- `RUN_GUIDE.md` — this file

Dataset source folder: `~/workspace/all-rack/kaggle-dataset/`
(`test.webm`, `slots-test-webm.json`, `weights/`, `scripts/`,
`identity/`). To re-upload a changed dataset:
`./kaggle datasets version -p ~/workspace/all-rack/kaggle-dataset -m "note"`.
