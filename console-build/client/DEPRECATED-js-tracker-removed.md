# Lab analysis moved to Python

Evaluation and Equipment Video call `/api/video-analysis`. The client keeps response types, calibration editing, video playback, evidence review and exports. It renders the backend's per-sample decisions.

The previous `pipeline.ts` runtime, `physicalSlots.ts` state machine, `eventEvidence.ts` window selection, `inferenceRun.ts`, `carryMotion.ts`, `rackPersistence.ts` and `detectionDisplay.ts` are retired. Their snapshots under `tests/fixtures/retired-lab` are parity references for existing tests. No production source imports that directory.
