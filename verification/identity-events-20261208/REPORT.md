# Duplicate review entries and retained identities — 2026-12-08

Duplicate review grouping is verified. Tracking fragmentation is reduced, but perfect identity continuity is **not verified** and known failures remain. No scoring, model, confidence, calibration, slot, carrying, or EMPTY-buffer rule was changed.

## Code changes

- `identity/retained_botsort.py:31`: compare ReID galleries against all candidate detections; appearance plus normalized displacement can recover an identity outside the old spatial gate. Cosine cutoff remains **0.55**, gallery remains **5** (the values already present in this checkout). Ambiguous lost identities are not forcibly assigned.
- `identity/retained_botsort.py:76`: associate currently active people first, then match remaining detections against retained lost IDs, using one-to-one assignment. An explicit high-confidence appearance disagreement cannot be overridden by box overlap in this pass.
- `identity/retained_botsort.py:95`: enforce the existing **60-second** lifetime with source timestamps when available, including discontinuous source time jumps. Legacy callers without timestamps retain sample-rate-based expiry.
- `identity/retained_botsort.py:152`: prevent Ultralytics' IoU-only active/lost cleanup from silently deleting a different retained identity, or a newly created person in the same location.
- `backend/pipeline/all_rack_pipeline.py:446`: ignore exact repeated item transitions. Simultaneous unmatched RETURN observations for the same track and unknown slot become one zero-point review incident, preserving each item/point in `observations`. Distinct times, known slots, and separately matched takes remain separate. This does not infer that two boxes mean two physical dumbbells.
- `backend/pipeline/all_rack_pipeline.py:709`: pass actual video time to the shared tracker. The API and batch path use this same implementation.

## Duplicate replay

Fresh source replay: `test2.webm`, **5:20–6:25**, **65 samples at 1 fps**, built-in zones and no physical slot calibration. Result: **0 START, 2 STOP, 1 RETURN-review event at 6:09, 0 points**. Its two observations are equipment tracks **48 and 24**, both confirmed at 6:11; the run-local carrier is T4/P4. Evidence: `return-window.json`. The run took 114.75 seconds while other diagnostics were running.

This verifies review grouping, not whether a physical re-rack happened. Existing saved EV-2503/2504 and operator decisions were not changed. Old run #18 will not retroactively show new results.

## Controlled tracking comparison

Same saved person detections and embeddings, same model thresholds, BoT-SORT configuration, no GMC image input in either side. These are **0.5-fps replays**, not the user's latest 553-sample run.

| Clip | Samples | Reported track IDs before → after | Highest issued visible ID before → after |
|---|---:|---:|---:|
| test.webm | 114 | 28 → 16 | 95 → 65 |
| test2.webm | 277 | 77 → 33 | 265 → 137 |

Files: `before.json`, `after.json`; immutable prior adapter: `baseline_retained_botsort.py` (verification fixture only). A highest track number includes IDs spent on tentative tracks; it is not a count of people. Fewer IDs alone does not prove correct associations.

## Fresh 1-fps source comparison

The final source test completed **553 samples** of `test2.webm`, with actual person detection, actual ReID embeddings and image-based GMC supplied to both trackers. Both adapters received exactly the same inputs. **Reported track IDs: 102 → 44. Highest issued visible ID: 351 → 239.** The test took **97.31 seconds**, including a single detection/ReID pass and both tracker versions. This is a **tracking-only benchmark**, not full rack/event inference performance. Results: `source-test2-comparison.json`; log: `source-tracking-final.log`.

The first final-version attempt was terminated with SIGTERM before completion; its partial log is `source-tracking.log`. The earlier `source-test2-preliminary-comparison.json` tested an intermediate implementation and must not be used as the final result.

## Visible-frame findings and remaining failures

In `test-webm-identity-review.jpg`, the grey-cap man keeps **T6** at reviewed 26, 28, 36, 38, 40 and 42-second frames after the change. He no longer takes the seated man's ID at the reviewed 38-second frame. The seated man is T4 at 26/42s but T7 at 40s: **seated-person continuity still fails**. Absence of a drawn confirmed track at another frame is not evidence that the person left.

Fresh 1-fps `test2.webm` source-frame checks still show grey-cap T8 at 26s and T2 at 38/46s. Thus this does **not** establish a universal 60-second ID lock or zero ID switches. Detector misses, overlapping person crops and ambiguous appearance remain limitations. The held-pair detector gap is unchanged. No new event or score is claimed as frame-verified.

## Regression and activation

- 10 new Python regression tests pass: overlap cleanup, large motion, active-before-lost priority, active appearance rejection, timestamp-based expiry, ambiguous recovery, grouped reviews, distinct placements, two matched-item returns, repeated-transition idempotency.
- Existing 5 Python rule tests pass; retention checks at 0.5/1/3 fps and different-person rejection pass.
- Existing client suite: **36 passed, 0 failed**. No client source changed in this fix.
- The running host backend cannot be reached from this execution environment (`localhost:8001` connection failed). Live browser activation is **CANNOT VERIFY**. Restart the local console/backend with `bash start-console.sh --restart`, refresh, and start a new evaluation. A frontend rebuild is not needed for these Python-only changes.
