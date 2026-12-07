# Lab and batch consolidation

The Lab and production batch commands now call `backend/pipeline/all_rack_pipeline.py::process_video`. The backend returns frame state, carrying observations, track IDs and groups, events, score proposals and evidence references. The console renders those results and continues to own calibration editing, video review and operator decisions. See the [pre-change duplication audit](AUDIT.md).

## Changes and entry points

| Source | Change |
|---|---|
| `backend/pipeline/all_rack_pipeline.py:35` | One configuration contract with fixed CAM04/person thresholds, 32 slots, 10s hold and EMPTY buffer, and 300s grace. Supports a 30s testing grace. |
| `backend/pipeline/all_rack_pipeline.py:130` | Local ONNX detector sessions using the bundled model files. FFmpeg samples on the source presentation clock. |
| `backend/pipeline/all_rack_pipeline.py:212` | Three fresh observations and three missed-sample intervals for rack persistence. Physical slot visibility pauses the EMPTY timer while evidence is unknown. |
| `backend/pipeline/all_rack_pipeline.py:293` | Carrying transitions use observed dumbbell motion and person containment. Rack interaction is checked at transition time. Slots enrich attribution when available. |
| `backend/pipeline/all_rack_pipeline.py:383` | Appearance grouping uses three large observation boxes and cosine ≥0.60. Groups cannot join tracks seen together. |
| `backend/pipeline/all_rack_pipeline.py:439` | Take matching and scoring are shared by both callers. Expired takes remain eligible for return matching. Unmatched placements remain at zero. |
| `backend/pipeline/all_rack_pipeline.py:504` | FFmpeg encodes real event excerpts as H.264 MP4 with `yuv420p` and faststart. |
| `backend/pipeline/all_rack_pipeline.py:534` | `VideoAnalysis` integrates actual BoT-SORT through `identity/retained_botsort.py:14`. Detector observations carry the case-specific geometry. The adapter retains IDs for 30 sampled-video seconds. |
| `backend/pipeline/all_rack_pipeline.py:909` | `process_video(video_path, config, …)` returns the canonical result and optionally writes evidence and annotated samples. |
| `backend/video_pipeline_api.py:54`, `backend/native_app.py`, `backend/app.py` | Python analysis routes run a single active video job and support status, cancellation, result download and clip retrieval. |
| `scripts/run_allrack.py:41`, `scripts/run_evaluation_job.py:9` | Batch JSON, CSV, optional JPEGs and H.264 clips use the same entry point. The old evaluation worker delegates to this command. |
| `console-build/client/src/live/backendAnalysis.ts:1`, `console-build/client/src/Evaluation.tsx:575` | Upload, progress polling, playback and rendering. Existing timeline, inspector, tracks, funnel, review, marked export and CSV use backend results. |
| `console-build/client/src/EquipmentVideo.tsx:167` | Separate equipment upload uses the canonical CAM04 detector in `equipmentOnly` mode. No person tracker is created. The backend returns plate counts for saved operator polygons. |
| `console-build/server-local.ts:210`, `console-build/client/src/live/media.ts:98` | Evidence accepts H.264 MP4 and keeps existing WebM clips playable. The authenticated console forwards analysis uploads to the local Python service. |
| `start-console.sh:132`, `backend/requirements-native.txt`, `backend/Dockerfile` | Wire the Python runtime into the launcher and backend image. Local dependencies installed in `.venv-native` from existing caches. No container or remote deployment was run. |

### API and batch inputs

The console uses the same-origin `/api/video-analysis` proxy on port 8000. The Python service listens on loopback port 8001 when run by `start-console.sh`.

- `POST /api/video-analysis/jobs` takes a JSON configuration and returns `{ "id": "…" }`. For the benchmarks the only field is `sampleFps: 0.5`. Optional fields include `graceSeconds`, `zones`, `slotBoxes`, `emptyReferences`, `skipUnchanged`, `personDetail`, `equipmentOnly` and `equipmentZones`. Slot boxes are normalized and zones use CAM04 coordinates. Empty references are indexed in slot order.
- `PUT /api/video-analysis/jobs/{id}/source` takes the raw file bytes, up to 1 GiB. MP4, WebM and MKV were exercised at the backend. `GET /api/video-analysis/jobs/{id}` returns status and the latest processed frame. `DELETE` cancels or releases the job.
- `GET /api/video-analysis/jobs/{id}/result` returns JSON with `frames`, `events`, `tracks`, `identities`, `trackIdentity`, `transitions`, score counts, `diagnostics`, source dimensions and `elapsedSeconds`. Equipment mode returns plate boxes and zone counts with each frame and an empty event list. `GET /api/video-analysis/jobs/{id}/clips/{name}` serves an event's `clip` reference. The event includes the exact source `windows`.
- `scripts/run_allrack.py VIDEO --sample-fps .5 --out-dir NEW_DIRECTORY` writes that same result to `events.json` plus `per_frame.csv` and `clips/`. `--config` accepts the job JSON. `--slots` accepts the Lab's 32-box export or the calibrated 2-D batch format. `--zones` accepts `calibration.json`. Legacy rail calibration yields projection diagnostics and unknown physical slot IDs. `--render-dir` writes annotated sampled JPEGs.

This refactor replaces the browser's manual ONNX model override buttons with local service status. The fixed shared models are used for both callers. The browser still needs to decode the selected video for interactive source playback. Browser-specific codec and playback checks remain open. When polygons change after the run, the client can preview plate counts against the boxes already returned by the backend.

### Retired implementations

Production source search for `runBrowserPipeline`, `PersonTracker`, `IouTracker`, `CarryMotion`, `SlotHistory`, `RackPersistence`, `eventWindows`, `analyzeVideoSamples`, `sameEmptyPatch` and `runYolo` returned **0 matches**. The retired Lab source is isolated under `console-build/client/tests/fixtures/retired-lab`. The [retirement marker](../../console-build/client/DEPRECATED-js-tracker-removed.md) records why those fixtures exist.

| Lab file | Prior lines retained in the fixture | Production status |
|---|---:|---|
| `pipeline.ts` | 1–1381 | Response types and drawing geometry remain |
| `physicalSlots.ts` | 1–125 | Calibration shape validation and scaling remain |
| `eventEvidence.ts` | 1–41 | Save-button eligibility remains |
| `carryMotion.ts` | 1–187 | Removed from production |
| `rackPersistence.ts` | 1–76 | Removed from production |
| `detectionDisplay.ts` | 1–67 | Removed from production |
| `inferenceRun.ts` | 1–223 | Removed from production |
| `ort.ts`, `ortAssets.ts`, `modelParts.ts` | 1–886, 1–59, 1–57 | Browser model runtime removed from production |

`analyze_slots.py`, `analyze_slots_2dbox.py`, `analyze_slots_2dbox_v2.py`, `analyze_slots_2dbox_v3.py`, `analyze_slots_2dbox_v4.py` and `analyze_segment.py` now call the canonical batch CLI at lines 1–5. The previous implementations are preserved as `.disabled` source under `retired-python`, respectively 644, 1301, 1574, 1800, 1931 and 657 lines. Historical probe, dataset and results aggregation utilities are outside the Lab and batch video entry points. No stored run output was migrated or overwritten.

## Verification

Benchmarks use the two full test clips at 0.5 fps, identical defaults, no custom calibration and Fast scan off. The harness uses real FastAPI ASGI requests including a streamed file upload, then launches the batch CLI separately. The comparison excludes elapsed time. File transfer and browser playback are outside processing time. CPU jobs overlapped for part of the benchmark.

### test.webm

| Check | Lab API | Batch |
|---|---:|---:|
| Samples | 114 | 114 |
| Track fragments / appearance groups | 40 / 10 | 40 / 10 |
| Carrying observations / contiguous windows | 23 / 12 | 23 / 12 |
| Filtered raw bin changes / held flips | 6 / 0 | 6 / 0 |
| Carry starts / stops | 0 / 0 | 0 / 0 |
| Events / net proposal | 0 / 0 | 0 / 0 |
| Processing | 149.801s, 1.31s/sample | 143.429s, 1.26s/sample |

Every frame, carrying track/time, identity, transition and event field matched. The [comparison artifact](comparison.json) records the exact per-track carrying windows and result hashes for both clips. Previous measured Lab fragments were 37. Real BoT-SORT produces 40. The grey-cap man is T17 at 28s, T1 at 30–36s, absent from the confirmed track list at 38s and T28 at 40–44s. The ID issue remains. The detector still misses the real pair TAKE at 26–28s. The previous Lab's false 30s placement is absent from the new output, so the funnel changed from 0 starts / 1 stop to 0 / 0. This run has different person associations through the handoff and the existing carry-motion gate produced no settled placement. The existing EV-2502 row remains pending with 0 points. It was checked read-only.

### test2.webm

| Check | Lab API | Batch |
|---|---:|---:|
| Samples | 277 | 277 |
| Track fragments / appearance groups | 99 / 15 | 99 / 15 |
| Carrying observations / contiguous windows | 60 / 22 | 60 / 22 |
| Filtered raw bin changes / held flips | 24 / 12 | 24 / 12 |
| Carry starts / stops | 1 / 0 | 1 / 0 |
| Events | TAKE 36s T22 unknown slot, MISSING 336s T22 unknown slot | Same |
| Net proposal | −1 | −1 |
| Processing | 355.523s, 1.28s/sample | 245.356s, 0.89s/sample |

The previous measured Lab result contained 91 track fragments. The [source frame sheet](test2-pickup-review.jpg) shows the grey-cap/seated man handoff at the reported pickup time. T22 attaches to a merged box at 36s and later to grey-cap. The −1 follows the false pickup proposal. It was never adjudicated or written to the live ledger. The [API's source excerpt](final/test2-api-0.mp4) contains 10s at the proposed pickup and 10s at grace expiry. The API and batch clip bytes also matched.

Both API measurements are below the supplied 2.8s/sample browser baseline. Similar runtimes on different machines are not established by this run.

### Other checks

- 34 existing client tests passed. The retired algorithm tests exercise preserved fixtures. Five separate tests against canonical Python cover EMPTY pause/reset, rack persistence, a late return, unmatched placement and configuration. The scoped Python retention test passed at 0.5, 1 and 3 fps. The existing v4 stitcher test passed 16/16 against its historical helpers.
- Local typecheck and build passed. Production bundle `main-t4j5dnq0.js`. The proxy and Event Log contract passed in process with an isolated temporary database, including authenticated upload forwarding, attachment of an MP4, pending status and HTTP 206 range playback.
- Backend MP4 and MKV tests found plate counts 1, 1, 2 on the same three samples and generated no events. Different source codecs can affect browser playback even when backend decode succeeds.
- Full browser acceptance is open. Binding a local test listener returned `EPERM`; the verification harness used the mounted ASGI application and console handlers directly. No host console restart or live-browser clicks were verified. Run `bash start-console.sh --restart` from the checkout to load the rebuilt pair of services on the PC.
- Model hashes matched the existing manifest. `weights/yolov8n.pt` retained MD5 `36a7051acd86ad4edba47bb562e3c80c`. No full Nov-24 job was started. Adjudicated scores remain `{}`.

The checkout filesystem showed 12 GiB free after the checks. No user files were deleted to free space.
