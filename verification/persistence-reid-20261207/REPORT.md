# Flicker, retained IDs and equipment upload — 7 December 2026

Implemented and built locally. **The system does not pass the complete footage acceptance checks.** Rack-state jitter is reduced, but the held-pair pickup is still missed and an identity switch remains visible at 38s. These changes do not establish live readiness or verified scoring.

## What changed

| File and line | Change |
|---|---|
| `console-build/client/src/live/rackPersistence.ts:12` | IoU-linked rack dumbbells need three consecutive fresh observations. Confirmed detections survive three sample intervals of disappearance. Moving detections restart confirmation. |
| `console-build/client/src/live/rackPersistence.ts:50` | A retained, currently unseen detection supplies UNKNOWN to physical-slot vacancy evidence. It cannot advance the EMPTY timer. Raw barbell observations remain available to the shared equipment pool. |
| `console-build/client/src/live/rackPersistence.ts:62` | Projection-bin diagnostics require three agreeing fresh observations before changing. Their geometry is unchanged. |
| `console-build/client/src/live/pipeline.ts:479` | Confirmed person IDs survive 30 seconds. Recovery requires a fresh ReID match at cosine ≥0.60 against the three largest-box gallery views. Missing embeddings and ambiguous matches cannot recover an ID by position alone. |
| `console-build/client/src/live/pipeline.ts:889` | Persistence feeds rack state. Current, unsmoothed detections continue to feed carrying. Projection timers pause on persistence-only readings; an occupied observation clears a vacancy candidate immediately. |
| `console-build/client/src/Evaluation.tsx:993` | Preview uses the rack filter. The inspector exposes an unclamped persistent-box diagnostic. |
| `identity/retained_botsort.py:14` | Actual BoT-SORT adapter retains lost IDs for 30 sampled-video seconds, requires ≥0.60 ReID recovery and keeps three largest-box views. It expires tracks before association and preserves an appearance-rejected newcomer through duplicate removal. |
| `scripts/analyze_slots_2dbox.py:242` | Installs that adapter using the actual sampling rate. Output records retention and recovery threshold at lines 1245–1246. No full Python video job was started. |
| `console-build/client/src/EquipmentVideo.tsx:29` | Separate equipment upload: plate inference, manual bench/machine/plate-rack polygons, review, save/load, sample inspection and JSON export. No dumbbell scoring in this uploader. |
| `console-build/client/src/live/equipmentZones.ts:26` | Exports normalized equipment zones plus native 2560×1440 machine/bench and plate-rack polygons. |
| `console-build/client/src/Evaluation.tsx:1382` | Imports equipment machine zones into the main calibration editor for review and explicit Save. Import does not auto-save. |
| `console-build/client/src/live/markedAss.ts:91`, `console-build/client/src/live/media.ts:85`, `console-build/client/src/EquipmentVideo.tsx:261`, `console-build/server/src/localMedia.ts:122` | Marked equipment download uses H.264 MP4, yuv420p and faststart. ASS overlays render in source coordinates before resizing. |

Model weights, rack/carry confidence 0.25, Lab person confidence 0.40, 32 slots, 10s hold, visibility-based EMPTY rules and 300s grace are unchanged. Carrying still means a dumbbell centre inside a person box; it receives no new persistence delay. No tracker was switched to ByteTrack, and no face identity was used. No user calibration was invented or saved.

## Replay method and exact comparison

Sources: checkout `test-clips/test.webm` (226.106617s) and the authorized `/home/waisf/Videos/Screencasts/test2.webm` (552.926928s), both 1680×1050. Independent CAM04/person/ReID observations were collected at **0.5 fps**, giving **114 / 277 samples**. Before and after code consumed the same saved detections and embeddings. Diagnostic inference used two CPU threads; deployed inference settings were not changed.

The archived 78-change/39-fragment and 155-change/112-fragment runs were not reproduced exactly. Their complete original browser inputs were unavailable. The table below is the controlled comparison, not a substitution for those historical measurements. Reported track fragments are the pipeline's listed, confirmed tracks; discarded tentative IDs are excluded.

| Metric | test.webm before → after | test2 before → after |
|---|---:|---:|
| Slot/bin changes before the existing hold | 74 → **6** | 145 → **24** |
| Raw in-zone equipment detections | 36–38 → **36–38** | 32–38 → **32–38** |
| Legacy counted diagnostic | 30–35 → **30–35** | 22–35 → **27–35** |
| New persistent rack-box diagnostic | unavailable → **34–37** | unavailable → **32–38** |
| Confirmed projection occupancy | 31–32 → **32–32** | 26–32 → **26–32** |
| Listed track fragments | 40 → **37** | 95 → **91** |
| Appearance groups | 9 → **9** | 11 → **12** |
| Unresolved listed fragments | 4 → **6** | 5 → **7** |

The smaller change count measures filtered state input. It does not mean the underlying detector stopped flickering. The test.webm counted range did not narrow. Track reductions are modest; appearance grouping did not improve. The persistent count remains above 32 and is not a physical dumbbell inventory.

## Frame acceptance results

- **FAIL — real pickup preserved as an event:** [pickup/handoff frames](pickup-handoff.jpg) show the grey-cap man empty-handed at 24s, collecting at 26s and holding the pair at 28s. Replay still records **0 TAKE**. Projection occupancy stays 32; the real pair loss is not recovered. Exact physical slot IDs remain CANNOT DETERMINE.
- **FAIL — false return proposal eliminated:** replay still proposes RETURN at **30s, T12, zero points**, although footage shows the approach/handoff rather than a rack return. At 40/48/69s, checked footage shows continued possession/use and no re-rack: [source frames](no-return-review.jpg). There are no event proposals at those three times. EV-2498 was read from the real console DB: **pending, 0 points**. It was not modified or verified as a return.
- **PASS for checked flicker dips; incomplete physical validation:** [50/52/54s and 128/130/132s](dip-review.jpg) show no new rack take or placement in those checked frames. The 52s projection dip disappears. This controlled baseline has no confirmed dip at exactly 130s; its other dip is 146–174s. Do not relabel that as the archived 2:10 dip. Continuous physical occupancy for hidden regions is CANNOT VERIFY.
- **PASS — isolated retention behaviour:** actual BoT-SORT recovers ID1 after a 28s gap at 0.5/1/3 fps; absence exceeding 30s creates ID2. Orthogonal appearance at the same position creates a different ID. Gallery size stays ≤3. Lab tests cover same-ID recovery at 30s, expiry, missing embeddings and conflicting/ambiguous appearances.
- **FAIL — continuous correct identity through the handoff:** grey-cap remains **T12 at 24–36s**, with seated man **T10**. At **38s**, T10's box covers grey-cap; at 42s the seated man has T23. This switch also occurs in the before replay. [Exact frame evidence](identity-switch-review.jpg). Post-run P5 joins T12 and T23, mixing these people. Thus the lower ID count is not proof of correct identity.
- **FAIL — fragmentation target:** test.webm P5 contains six fragments. test2's worst group, P3, contains **20**. All such groups remain appearance estimates. A correctly labelled same-area departure/replacement case in real footage is CANNOT VERIFY; only the controlled wrong-appearance case passed.

See [occupancy chart](occupancy-comparison.png), [numbers](comparison.json), saved before/after outputs and observation JSONL files. `replay.ts` uses the preserved `baseline-live/` snapshot, so the comparison does not depend on a temporary baseline path.

## Equipment upload and video checks

CAM04 ONNX metadata contains exactly `dumbbell`, `weight_plate`, `barbell`: **zero machine or plate-rack classes**. Both clips produced **1–3 plate proposals per sampled frame**. At 26s: 3; at 28s: 2. [Actual model overlay at 28s](detections-028.jpg) includes the visible machines with no machine-class boxes. Plate proposals are not a frame-verified plate inventory and can contain false positives.

Machines, benches and plate racks are user-drawn calibration zones, as requested. **Zero user zones were created during verification.** Save-format and native-coordinate mapping tests passed; the [format example](equipment-calibration-format-example.json) is explicitly synthetic and must not be imported as verified calibration. If automatic machine/rack classes are requested later, a proposed initial experiment is 150–250 distinct CAM04 frames covering views, occupancy and lighting, with machine/bench/plate-rack boxes and a temporally separate validation set. No training started.

**PASS — local handler upload → encode → download:** [marked diagnostic MP4](equipment-marked.mp4) contains real source 26–30s. Upload/encode returned 200; FFprobe confirms H.264, yuv420p, 840×526, 25 fps, 4.000s. [Rendered frame](equipment-marked-frame.png). This is a four-second diagnostic; the new UI export accepts the selected full video. Full-length export was not exercised.

## Checks, deployment and remaining limits

- **34 client tests passed**, zero failed; typecheck passed; client/server build passed. Local bundle: `main-rcyervt4.js`, deployed under `console-export/dist`.
- Event contract test with a temporary DB passed: unmatched placement pending/0 points, real source clip attached, range playback 206, HEAD 200. No test event was inserted into the real ledger. This tested handlers in-process, not a running browser.
- Protected person PT MD5 remains `36a7051acd86ad4edba47bb562e3c80c`. ReID is 9,873,245 bytes, MD5 `6d01b3f9cd3f166a4fdca8cc3ec3039f`. [Model provenance](model-provenance.json).
- **CANNOT VERIFY — browser clicks or live :8000 health:** this execution environment denies local socket binding (`EPERM`), and localhost health was unreachable here. Restart with `bash start-console.sh` and refresh to load the new server routes and bundle. No working host process was stopped.
- **Python live parity remains open:** the existing script still loads `dumbbell-v3` at lines 216–219 and reports person 0.25 / carry 0.50 at lines 1247–1248. This task changed its retention only. It must not be presented as matching the Lab's carrying-based path or confidence configuration.
- No Git, publishing, unrelated database access, model replacement, user-file deletion or stopped full 2-D/FT job was used. The known held-detector gap and identity association failure remain open. Adjudicated scores remain `{}`.
