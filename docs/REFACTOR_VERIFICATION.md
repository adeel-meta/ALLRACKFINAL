# Refactor verification — 14 December 2026

The reliability and bounded-performance changes below are implemented locally. The original audit is [REFACTOR_PLAN.md](REFACTOR_PLAN.md); the supported architecture is [RUNTIME.md](RUNTIME.md). This is not a claim that every long-term audit item or the cPanel deployment has been completed.

## Implemented

| Audit area | Change |
|---|---|
| F01, F13 | Caddy sends public API traffic through operator authentication. Docker and local launchers use the native Python app. Readiness checks required model files, encoding tools and storage. Restart policies and healthy-backend startup dependency added. |
| F02, F03 | Versioned atomic job manifests and durable report/clip save supervisors. Completed results survive restarts; interrupted inference can rerun its retained video. Missing save metadata and repeated failures stop indefinite browser polling with explicit recovery states. |
| F04, F05 | Persisted compact report/result endpoints avoid parsing full frame documents in Bun. UI distinguishes analysis, verification, report availability and clip finalization. Failed encodes can retry separately using existing verified event windows. |
| F07 | No JPEG encoding for native preview by default. Complete uploads encode only requested event windows instead of continuously transcoding the entire source for live evidence. Unused browser inference/preview helpers removed. |
| F08, F14 | Upload-first barrier retained; committed disjoint chunks survive reconnect/restart and identical replay is idempotent. Activity-based expiry, optional chunk checksum verification and original-file checks. Expired login retains interrupted uploads. Login throttling and consistent 401 recovery added. |
| F09 | Report persistence limits now cover the accepted 24-hour, 5-fps event cadence, including runs over 20,000 samples / 500 events. |
| F11, F12 | Database sequences for event IDs; indexed batch lookups and relationship columns; SQL daily summaries; less frequent foreground-only polling. Member deletion is transactional with foreign keys and a durable portrait cleanup queue. |
| F13, F15 | Lifecycle, summary, supervisor, ID allocation and cleanup helpers extracted. Production server entry point included in typechecking. Direct dependency/runtime pins, CI verification workflow and runtime documentation added. |

Event confirmation, source-time thresholds, identity attribution and scoring rules were preserved. No revoked B3 +1 rule was introduced.

## Verification performed

- **103 Bun tests passed**, including 11 PostgreSQL integration tests, 390 assertions. All database tests used an isolated PostgreSQL 16 cluster and disposable database, not the operator ledger.
- **87 Python tests passed:** 26 video API/recovery/media tests, 47 canonical rule/configuration tests, 12 identity/event tests and 2 deployment credential tests.
- Client, server and production-runtime TypeScript checks passed; portable client/server build passed; `git diff --check` passed.
- Real-model HTTP smoke: four seconds copied from the actual `test.webm`, 21 samples, no confirmed events in this short excerpt. Verified full-upload barrier, authenticated API access, frontend restart during inference, report save, and retrieval of the same report/run ID after restarting both services. This does not establish full-video accuracy or event detection coverage.
- Separate recovery fixture: failed event encode, including an interrupted existing output file, retried to a playable MP4 with HTTP 206 range delivery. Detector invocation was prohibited; event fields and score remained identical. Source-window live evidence generation is covered separately.
- Browser smoke using current Evaluation source and actual footage: 1.1019 seconds of video advance over a 1.1-second observation, playback rate 1, 32 displayed frames, visible footage, markings available after rewinding to analysed time, zero JPEG preview requests. This verifies playback independently from inference; it does not claim live full-frame model throughput.
- Local console restarted at `http://localhost:8000`; Python readiness passed at loopback port 8001. Unauthenticated public analysis requests return 401 as intended.

The HTTP/restart test is reproducible with `verification/runtime/smoke.py`. Other tests run through the verification workflow commands. The workflow itself has not yet executed on GitHub.

## Measured performance and remaining work

The audit profile attributed approximately 89% of a short warm CPU run to ONNX inference. A six-pass warm equipment-model diagnostic measured median latency of 0.955 s (one thread), 0.539 s (two) and 0.419 s (four), with identical model output in this probe. The existing four-thread default was retained. These measurements do not demonstrate a before/after detector speedup.

Remaining work is explicit:

- F06: benchmark full `test.webm` and `test2.webm` on the actual cPanel host, including CPU quota, memory, storage and encoding timings. Hardware acceleration/model changes need event and identity comparisons; 1× full-frame inference is not guaranteed on CPU.
- F10: incremental live-history computation remains a separate change requiring prefix-by-prefix equivalence tests. Canonical event calculation was not rewritten for speculative speed gains.
- F04/F09/F11: full frame/event pagination and large-ledger load budgets remain to be implemented/measured. Compact summaries remove the immediate full-frame download cost, but requested detailed output can still be large.
- F07: final verified clips and provisional clips are not blindly reused when their windows differ. A further reduction needs timestamp/window parity evidence.
- F13/F15: clean Docker image build, Caddy/cPanel end-to-end verification and rollback drill are pending. No Docker daemon is available in this workspace. Transitive dependency/digest locking, broader component decomposition and research-asset archiving remain separate release work.

No code was pushed or deployed by this implementation pass. The previously modified TypeScript build-info files were not treated as authored source changes. Retained jobs have finite storage/time limits; pre-upgrade in-memory jobs cannot be recovered after their old process exits.
