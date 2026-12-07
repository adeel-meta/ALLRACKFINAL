# ALL Rack — Labeling Guide (Exp4)

Label ONLY these 3 classes. Do NOT label racks, machines, benches — those
become fixed ROI polygons at calibration, never detections.

## Classes

| id | name         | Label when... |
|----|--------------|---------------|
| 0  | person       | Any person visible in the frame (full or partial, min ~30px tall) |
| 1  | dumbbell     | A dumbbell — on the rack, on the floor, or in someone's hand |
| 2  | weight_plate | A loose weight plate (on floor, on machine pegs left loaded). Only needed if Camera 3's rule (Discovery) is "plates removed after use" |

## Box rules

- Box the **whole object**, tight edges. For a dumbbell: include both heads + handle.
- **Occluded?** Label it if ≥ ~40% is visible. Skip if it's just a sliver.
- **Dense rack rows:** every distinguishable dumbbell gets its own box, even if touching neighbours. This is the hard case — be meticulous here.
- **Tiny/distant:** label down to ~15px; below that, skip (model won't learn it anyway).
- **Person holding dumbbell:** label BOTH the person box and the dumbbell box.

## How many / which frames

- Target: **200–300 frames** per camera view needing fine-tuning (Cam 1, Cam 2; Cam 3 only if plates are in scope).
- Diversity checklist — cover ALL of these:
  - [ ] empty rack
  - [ ] full rack
  - [ ] person removing a dumbbell
  - [ ] person returning a dumbbell
  - [ ] dumbbell left on floor
  - [ ] 2+ people at the rack at once
  - [ ] occlusion (person blocking rack, dumbbells behind dumbbells)
  - [ ] different times of day / lighting
- Source frames: run `python scripts/extract_frames.py --video camX_raw.mp4 --camera camX --mode diverse --n 300`
  then label the `frames/camX/diverse/` pool.

## Tools (pick one)

- **Roboflow Annotate** (easiest, free tier) — upload frames, draw boxes, export "YOLOv8" format
- **CVAT** (self-hosted, cvat.ai) — good for larger teams
- **Label Studio** — fine too; export YOLO format

Export layout must be YOLO: `images/` + `labels/` with matching filenames,
plus a `data.yaml` listing `names: [person, dumbbell, weight_plate]`.

## Quality gate before training

- 10% of frames double-checked by a second person (or yourself next day).
- Run `merge_datasets.py` — it reports invalid boxes and drops them; if
  `invalid_boxes` is high, fix the source instead of ignoring it.
- Sanity: average ≥ 3 dumbbell boxes per rack frame. If most rack frames
  have 0–1 boxes, the labeling missed the dense rows — redo.
