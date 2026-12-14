# ALL RACK engineering audit and refactor plan

> Implementation update (14 December 2026): the findings below describe the original audit revision. See [verification and remaining work](REFACTOR_VERIFICATION.md) for the changes now implemented and tested.

Reviewed 14 December 2026 against `3176ac2be6a3b6dc71f6359a54643d3d10f7ae1f`.

## Decision

Keep the current Python event engine and PostgreSQL ledger. Refactor around them in small, independently verifiable changes. The immediate priorities are securing the deployed API boundary, making jobs and saves survive restarts, and separating report availability from evidence processing. Performance work should then target measured inference costs and redundant media processing.

The system has useful foundations: one canonical Python analysis entry point, source-time event rules, conservative attribution, bounded preview histories, transactional/idempotent operations in several ledger paths, upload size limits, and meaningful regression tests. These should survive the refactor.

This is an audit and implementation plan. No production behavior was changed, and no deployment or push was performed during the review.

## Scope and evidence

Reviewed the active upload → Python inference → preview → provisional events → final report → clip persistence paths, operator authentication, database schema/actions, Docker/Caddy/cPanel deployment, launchers, dependencies, tests, and repository storage. Historical training, experiment, and verification assets were inventoried; their algorithms were not all independently revalidated. Findings describe the checked-out revision. The server's exact deployed revision, resource limits, database size, network capacity, and logs were not verified in this audit.

Evidence categories used below:

- **Reproduced:** observed using isolated local calls or profiling.
- **Confirmed code path:** traced through current callers and implementation; the production incident itself was not reproduced.
- **Risk:** a failure or growth scenario supported by the implementation, requiring a targeted integration test.

### Validation baseline

| Check | Result | Limit |
|---|---|---|
| Python video API tests | 16 passed | Includes synthetic decoding and lifecycle fixtures; not a cPanel run |
| Python canonical rules, recognition, thread configuration | 47 passed | Does not establish accuracy on every real gym scenario |
| Python identity/event regressions | 12 passed | Existing regression cases |
| Deployment credential tests | 2 passed | Compose configuration tests, not a rebuilt deployment |
| Client and selected server tests | 99 passed, 360 assertions | PostgreSQL integration suite excluded |
| Client/server TypeScript checks | Passed | Current configs omit production `server-local.ts` |
| PostgreSQL migration/concurrency tests | Not run | Need an explicitly disposable test database |

Total: **176 tests passed**. Passing unit tests do not establish restart recovery, cPanel throughput, or full end-to-end correctness.

### Local performance observation

Actual `test-clips/test.webm`, first four seconds, 20 samples at 5 fps, CPU provider with four inference threads. Evidence generation and member recognition were disabled for this diagnostic. The warm run used `cProfile`; this was not an isolated hardware benchmark or an event-accuracy test.

| Measurement | Observed |
|---|---:|
| Cold run | 17.274 s |
| Warm run | 15.183 s |
| ONNX Runtime inference cumulative time in warm profile | 13.473 s, approximately 89% of wall time |
| Equipment detection cumulative time | 11.924 s |
| Preview JPEGs generated | 20, totaling 10,026,975 bytes |
| JPEG encoding cumulative time | 0.154 s |

The model is the dominant measured bottleneck. Removing unused JPEG work helps resource use, but cannot by itself produce a several-fold inference speedup. These timings must not be presented as server performance or extrapolated into a promised whole-video completion time.

### Current runtime map

```mermaid
flowchart LR
    Browser[Browser: native video and overlays] --> Caddy
    Caddy -->|console and video-analysis| Bun[Bun console API]
    Caddy -->|other /api routes| Python[Python app plus legacy API]
    Bun --> Python
    Bun --> PG[(PostgreSQL ledger)]
    Bun --> Media[Persistent console media]
    Python --> Jobs[In-memory jobs and temporary artifacts]
    Python --> Engine[Canonical analysis engine]
    Engine --> ONNX[CPU ONNX models and tracker]
    Engine --> FFmpeg[Decode, preview and evidence work]
```

## Findings

Priorities: **P0** urgent production boundary problem; **P1** high-impact reliability/performance work; **P2** maintainability or scale issues to address after the critical path. Each finding includes a verification target for its implementation.

### F01 · P0 · Public routes bypass the current operator authentication

**Confirmed code path; router behavior reproduced locally.** [Caddyfile:8](../Caddyfile#L8) sends only `/api/video-analysis/*` through Bun. Other `/api/*` routes go directly to Python. Docker starts [backend/app.py](../backend/Dockerfile#L21), which includes unauthenticated native-inference and portrait-check routers alongside the old fixed-demo-login API. The shared routers have no operator-auth dependency: [native_infer.py:105](../backend/native_infer.py#L105), [member_capture_api.py:77](../backend/member_capture_api.py#L77), [app.py:207](../backend/app.py#L207).

Local `TestClient` calls to the native inference health/cache routes returned 200 without authentication; portrait checking reached input validation without authentication. Native model upload/inference can consume resources independently of the video job worker. The old API has its own settings/member store and evaluation launcher. This undermines both the authentication boundary and the single-job resource policy. The video-analysis route itself is protected by the current Caddy rule; do not confuse that with coverage of the other routes.

**Change:** route supported public API traffic through one authenticated gateway, remove or disable legacy/demo routes in the production entry point, and explicitly restrict internal-only model loading. The direct published Caddy listener is HTTP; provide HTTPS through the verified cPanel TLS proxy or a TLS listener before public credential use. Preserve legitimate portrait and analysis calls.

**Gate:** unauthenticated requests cannot read protected application data, start analysis, upload a model, or run inference through any public route. Test through the actual Compose proxy, including session expiry and expected health exceptions.

### F02 · P1 · Jobs and report-saving workers do not survive service restarts

**Confirmed code path.** Python uses a module-level `jobs` dictionary and `tempfile.mkdtemp`: [video_pipeline_api.py:56](../backend/video_pipeline_api.py#L56), [video_pipeline_api.py:178](../backend/video_pipeline_api.py#L178). That temporary directory is not a persistent Compose volume. A process restart loses the index; container replacement also loses its writable-layer artifacts.

Bun independently stores save supervisors in a process-local `backgroundJobs` map: [server-local.ts:30](../console-build/server-local.ts#L30). A watcher starts only when a job is created, at line 179. Status reads do not reconstruct it. A frontend restart can therefore leave Python running successfully with no worker to save its report/final clips. Already committed ledger rows and media remain; unfinished saves are the problem.

**Change:** persist job identity, run key, immutable input/config/model versions, stage, artifact paths, save acknowledgments, and worker lease. Reconcile unfinished work on startup. Use a mounted job directory and PostgreSQL metadata. A backend restart must retain completed artifacts and explicitly mark interrupted inference; exact tracker continuation requires a separately validated checkpoint design.

**Gate:** restart frontend during inference and during finalization; the same run eventually saves once. Restart backend; completed reports remain retrievable, unfinished runs become recoverable/interrupted with a clear action. No duplicate events or points.

### F03 · P1 · Missing save state can leave the browser polling forever

**Confirmed code path.** [backgroundAnalysis.ts:86](../console-build/client/src/live/backgroundAnalysis.ts#L86) loops while the previous `backgroundSave.saving` remains true. A successful response without `backgroundSave` leaves that value unchanged and resets its error count. This is a concrete consequence of F02, even when Python is already done.

**Change:** explicit `save_pending`, `saving`, `saved`, `retryable_error`, and `supervisor_missing` states, with server reconciliation. A successful HTTP response must not imply successful persistence. Bound stalled polling and expose recovery without creating a new analysis run.

**Gate:** repeated HTTP 200 responses with missing save metadata produce recovery/error state, never indefinite “saving.” Auth loss and server restart are separate, actionable states.

### F04 · P1 · “Summary” reports still load full frame data in Bun

**Confirmed code path.** [server-local.ts:201](../console-build/server-local.ts#L201) strips `view=summary`, fetches the full Python JSON, parses it, then removes `frames`. [analysisBackground.ts:154](../console-build/server/src/analysisBackground.ts#L154) also downloads the full report to persist summary fields. Python [result/report routes](../backend/video_pipeline_api.py#L472) only expose the large serialized documents. Browser response size was improved, but upstream transfer and parsing costs remain.

The engine retains all sampled rows in memory and writes large report/result documents: [all_rack_pipeline.py:1810](../backend/pipeline/all_rack_pipeline.py#L1810), [video_pipeline_api.py:223](../backend/video_pipeline_api.py#L223). Loading detailed results in the client accumulates bytes before JSON parsing: [backendAnalysis.ts:214](../console-build/client/src/live/backendAnalysis.ts#L214).

**Change:** generate and persist a native Python summary, sample count, event/clip manifest, and separate frame-detail artifacts. Serve frame detail by cursor/time window. Adapt Bun's saver to the summary contract. Do not remove history that the current event engine needs until its access requirements are tested.

**Gate:** fetching/saving a summary never reads the full frame artifact. Increasing frame count at fixed event count does not grow summary size. Benchmark peak memory and summary latency with slow connections and long-video fixtures.

### F05 · P1 · Sample completion hides substantial finalization work

**Confirmed code path.** The final sample is published before `recorder.close(drain=...)`, final wrist/appearance verification, scoring, and clip encoding: [all_rack_pipeline.py:1900](../backend/pipeline/all_rack_pipeline.py#L1900). The report callback occurs after these earlier steps, at line 1941. [LiveEvidence.close](../backend/pipeline/live_evidence.py#L117) waits for its worker. Job status remains `running` while the sample counter can be at 100%.

**Change:** publish separate stages and stage-specific progress: uploading, queued, analysing, verifying events, report ready, encoding evidence, saving, complete. Move evidence tasks behind independent durable statuses. Publish the final verified report as soon as it is available, with pending/failed clip entries explicitly represented.

**Gate:** blocking clip encoding does not block an already verified report. Every expected event clip is either playable, pending, or failed with a retry action. No 100%-analysis indicator masquerades as total completion.

### F06 · P1 · Inference is CPU-only and dominates measured runtime

**Reproduced profile plus confirmed code path.** [session():270](../backend/pipeline/all_rack_pipeline.py#L270) hard-codes `CPUExecutionProvider`; Docker installs CPU Torch. Equipment/person detections run sequentially, and high-confidence people receive individual ReID inference calls: [predictions():1347](../backend/pipeline/all_rack_pipeline.py#L1347), [people():1240](../backend/pipeline/all_rack_pipeline.py#L1240). Every-source-frame mode adds detector work between event samples.

**Change:** add stage timings and a fixed benchmark harness first. Measure deployed CPU quotas, affinity, memory, contention, and available accelerators. Benchmark thread counts, supported graph/runtime optimizations, and batching where the exported model permits it. Make provider selection explicit with a reported fallback. Evaluate GPU execution only on suitable hardware. Lower precision, alternate models, reduced resolution, or changed ReID cadence are accuracy-sensitive experiments, not automatic cleanup.

**Gate:** compare end-to-end throughput, p50/p95 inference latency, RSS, and event/identity parity against the same fixtures and configuration. Avoid running more inference jobs merely to increase concurrency on an already saturated CPU.

### F07 · P2 · Preview and evidence work is duplicated or no longer consumed

**Reproduced JPEG waste; confirmed evidence path.** The API always supplies a preview callback, and sampled analysis encodes full-resolution JPEGs for every sample: [video_pipeline_api.py:232](../backend/video_pipeline_api.py#L232), [all_rack_pipeline.py:1872](../backend/pipeline/all_rack_pipeline.py#L1872). Current Evaluation playback uses the native local video; its `analysisPreview` helper has no active UI caller. The measured 20 JPEGs totaled approximately 9.6 MiB, although encoding took only 0.154 s locally.

[live_evidence.py:22](../backend/pipeline/live_evidence.py#L22) encodes a continuous 15 fps segment output, and line 99 transcodes selected clips again. [all_rack_pipeline.py:1947](../backend/pipeline/all_rack_pipeline.py#L1947) separately encodes final evidence from the source. Early and final windows may legitimately differ, so reuse must check identity, windows, source, and encoding policy.

**Change:** make JPEG previews opt-in and bounded by requested size/rate. For the required upload-first flow, evaluate generating event clips directly from the completed source instead of continuously transcoding it for partial-upload support. Cache only semantically identical evidence and wrist-verification work. Keep a verified fallback for incompatible formats and changed final events.

**Gate:** a native-playback run requests/encodes zero preview JPEGs by default. Reused clips cover exactly the required windows. Compare event results and final evidence against baseline; measure encoding cost separately from inference.

### F08 · P1 · Upload retention and recovery can discard usable progress

**Expiry and duplicate-range response reproduced locally.** Stream uploads update `upload_activity` but do not refresh `created`: [video_pipeline_api.py:384](../backend/video_pipeline_api.py#L384). Cleanup at line 78 removes an uploading job older than two minutes whenever no write is active. Calling an endpoint that runs cleanup between chunks can expire a recently active upload. An isolated job created 121 seconds earlier with current upload activity was removed.

A repeated committed range returns 409. Current client code checks acknowledged ranges after a lost response, which handles that case, but an actually incomplete range is fatal and tells the user to restart from the beginning: [backendAnalysis.ts:336](../console-build/client/src/live/backendAnalysis.ts#L336). Backend upload errors mark the job failed, at [video_pipeline_api.py:419](../backend/video_pipeline_api.py#L419).

**Change:** expire by last meaningful activity, preserve active/resumable uploads, persist committed ranges, validate content checksums, and support idempotent range retry plus resume. Preserve the full-upload-before-inference barrier. Tune chunk size/concurrency against measured network behavior; do not promise faster transfer from chunk changes alone.

**Gate:** uploads longer than two minutes survive status/active-job checks; disconnect midway through a range and resume without re-uploading committed ranges; retry after a lost response does not duplicate bytes; no analysis starts early.

### F09 · P2 · Accepted video limits exceed persistence limits

**Schema rejection reproduced by the console audit.** Python accepts up to 24 hours: [probe():221](../backend/pipeline/all_rack_pipeline.py#L221). [saveLiveRun](../console-build/server/src/actions.ts#L774) rejects more than 20,000 samples or 500 events. At 5 fps, the sample limit is approximately 66m40s. A 20,001-sample payload with 4,000.2-second duration failed validation. This does not explain the nine-minute incident, but longer accepted jobs can compute successfully and then fail saving.

**Change:** define one supported-job contract across admission, UI, engine, persistence, and exports. Page event/frame data rather than arbitrarily rejecting a completed run; enforce genuinely necessary resource limits before uploading/analysis.

**Gate:** boundary tests for duration, samples, events, file size, and large report persistence agree across all layers.

### F10 · P2 · Live snapshots repeatedly recompute growing history

**Confirmed code path; scale impact unmeasured.** Every two seconds of wall time, [process_video():1901](../backend/pipeline/all_rack_pipeline.py#L1901) computes `live_result`. That deep-copies tracks, re-scores transitions against stored frames, revisits appearance histories, and recalculates review events: [live_result():1543](../backend/pipeline/all_rack_pipeline.py#L1543). `offer_live_evidence` revisits the appearance changes again. Cost can grow with the run.

**Change:** instrument first, then maintain immutable event snapshots and incremental indexes/cursors. Preserve provisional retractions and the distinction between provisional events and verified final scoring.

**Gate:** long-run profiling shows bounded per-update work for unchanged history, and incremental/final outputs match reference results including retractions and ambiguous attribution.

### F11 · P2 · Dashboard polling and ledger operations scan growing tables

**Confirmed code path.** The app polls every two seconds: [App.tsx:129](../console-build/client/src/App.tsx#L129). Even compact state reads all members and all event rows needed for JS daily rollups: [actions.ts:211](../console-build/server/src/actions.ts#L211). Other paths scan event IDs to allocate the next ID, compare full JSON payloads, or parse all batches to find one event: [actions.ts:356](../console-build/server/src/actions.ts#L356), [actions.ts:910](../console-build/server/src/actions.ts#L910).

**Change:** use database sequences, explicit event/run relationships and indexed deduplication keys. Compute/cache ledger summaries in SQL, page large lists, and invalidate on changes. Existing recent-event indexes should be retained; additional indexes should follow measured query plans.

**Gate:** test representative 10k/100k event databases; measure query count, rows transferred, p95 response time, and confirmation contention. Preserve displayed totals and ledger authority.

### F12 · P2 · Member deletion has a partial-write/concurrency window

**Confirmed ordering; race not reproduced against PostgreSQL.** [actions.ts:506](../console-build/server/src/actions.ts#L506) separately clears references, deletes the member, and removes portraits. Member references lack foreign keys in the current schema/startup DDL. A failure or concurrent confirmation can leave inconsistent relationships.

**Change:** transactional deletion with appropriate locking and foreign keys using the intended deletion semantics; handle filesystem removal through retryable cleanup. Migrate existing invalid references deliberately. Retain historical event names and scoring evidence.

**Gate:** concurrent delete/confirm and injected DB/filesystem failures produce no dangling IDs or incorrectly applied points.

### F13 · P1 · Readiness and deployment do not prove the pipeline can run

**Health behavior reproduced; deployment risks confirmed in config.** `/api/video-analysis/health` imports `Config` and returns OK; it does not check model files or FFmpeg: [video_pipeline_api.py:104](../backend/video_pipeline_api.py#L104). Substituting a nonexistent required model path still produced `ok:true`. Compose only health-checks PostgreSQL, has no application restart policies, and does not wait for backend readiness. The redeploy script sleeps two seconds then checks routing, not a usable inference engine.

Local runs start `native_app`, while Docker starts `app`; native and Docker dependencies differ. A local attempt to import the deployed entry point failed because the native environment lacks `python-multipart`. This is environment drift, not evidence that Docker itself lacks the package. Docker/Bun and most Python dependency versions float; rebuilds need not reproduce the tested environment.

**Change:** one supported service entry point and dependency lock strategy; separate liveness from readiness checks for mandatory models, ffmpeg, storage and configuration. Pin release artifacts/toolchains, version model/calibration manifests, add application healthchecks, bounded startup waits, restart behavior, and graceful draining. Optional model failures should be reported as unavailable features rather than falsely blocking all work.

**Gate:** missing model/FFmpeg/read-only storage fails readiness clearly; fresh Compose installation and restart tests work; a deployed commit/model version is observable. Redeploy never silently destroys an active run.

### F14 · P2 · Authentication recovery is disconnected from run recovery

**Confirmed code path.** [operatorSession.ts](../console-build/server/src/operatorSession.ts#L3) keeps sessions in memory with a 12-hour lifetime. [App.tsx:95](../console-build/client/src/App.tsx#L95) checks authentication at mount; generic RPC errors lose structured HTTP status. A session expiry/restart can leave a mounted app showing repeated errors rather than restoring sign-in and the active run. Login also lacks request throttling.

**Change:** typed auth errors, central sign-in recovery, preserved run identity, bounded login throttling, and an explicit session persistence/rotation policy.

**Gate:** expire a session or restart frontend during a run; re-authentication reconnects to the same durable job without duplicate uploads or events.

### F15 · P2 · Monolithic files and stale production surface make fixes fragile

**Confirmed inventory and import searches.** `Evaluation.tsx` has 1,948 lines, `all_rack_pipeline.py` 1,966, `actions.ts` 961, and the legacy `app.py` 696. The problem is mixed responsibilities: media playback, upload/recovery, calibration, report persistence and rendering share one component; transport, model execution, rules and evidence orchestration are similarly intertwined.

Some current tests exercise retired browser-pipeline fixtures. Typechecks omit `server-local.ts`, and there is no tracked CI workflow. Root/backend documentation still describes retired/demo behavior, outdated rules, and commands/environment assumptions. These are operational defects, not merely formatting preferences.

**Change:** split around existing boundaries after adding lifecycle tests. Include actual production entry points in typechecking, create one test/verification command and CI, and document one supported runtime/deployment path. Preserve the canonical event implementation during structural extraction.

**Gate:** module moves preserve outputs and contracts; CI verifies the runtime that Docker ships; fresh setup documentation is executable and identifies historical references explicitly.

## Cleanup decisions

Do not delete operator data, calibration, active model weights, raw evidence, or regression fixtures as a cosmetic cleanup.

| Item | Evidence | Proposed treatment |
|---|---|---|
| `backend/app.py`, `backend/static/`, demo login/data, legacy JSON stores | Still included in production image | Remove from production entry point first; archive legacy UI after supported consumers are mapped |
| `latestPreview.ts` | Only test imports found | Remove once native-playback integration coverage replaces the obsolete helper tests |
| `preview.ts` | `presentCapturedFrame` and `previewWithFallback` unused by active UI | Remove those functions; **keep `previewPersonLabel`** |
| `nativeOrt.ts`, `analysisPreview`, `media.ts::openSamples` | No active client callers found | Trace all launchers/bridge consumers before retiring routes/assets/dependencies |
| `getEvalSamples`, `runEvaluation`, `pushEvalEvents`, `engine.ts`, embedded datasets | No current UI callers found; still server actions | Decide supported API status; remove unsupported production exposure, preserve useful fixtures |
| Old model weights and checkpoints | `weights/` is approximately 426 MiB of tracked working-tree files; three old ONNX models alone total approximately 234 MiB | Keep current manifest-required models; move experiments to a checksum-indexed artifact store after verifying research/script dependencies |
| `verification/` artifacts | Approximately 207 MiB tracked | Keep tests, adjudicated evidence and small fixtures; archive bulky outputs reproducibly |
| Other models/test clips/investigations | `models/` approximately 84 MiB; test clips approximately 60 MiB | Version/checksum required fixtures; separate optional research assets from deployment |
| Built portable bundles/cache files | Multiple launch/build paths and preexisting generated changes | Standardize source builds and release packaging; ignore disposable caches; retain intentional offline distribution artifacts outside routine source changes |
| Conflicting README/agent/runtime instructions | Hosted-artifact instructions coexist with portable Docker workflow | Document the ownership and build route explicitly; update stale claims and examples |

Sizes are sums of tracked files present in this working tree, not Git-history size or deployed-image size. Docker already excludes several large research directories. Archiving them mainly improves repository/distribution maintenance; it is not an inference optimization. Removing files from the tip does not shrink existing Git history; any history rewrite would be separate coordinated work.

## Target architecture

Use the existing services and database before adding another queue technology.

- **Console UI:** file selection/upload, native video playback, timestamped overlays, run stage, report and evidence status. Native playback remains smooth independently of inference throughput.
- **Authenticated console API:** operator actions, durable run queries, upload authorization, typed contracts. No required background workflow lives solely in a browser or Bun map.
- **Python worker:** single leased inference job initially, immutable run configuration, canonical event engine, persisted progress/artifacts and explicit interruption handling.
- **Evidence worker:** bounded concurrency, idempotent clip/verification tasks, independent retry and completion state. It must not starve inference or delay an available report.
- **PostgreSQL:** job metadata/leases, event proposals and revisions, final report metadata, evidence tasks, save acknowledgments and the operator-confirmed ledger.
- **Persistent media storage:** source files while recovery/evidence needs them, summary manifests, frame-detail artifacts and clips; retention based on persisted lifecycle/acknowledgment rather than process age.

Initial job states should distinguish `uploading → queued → analysing → verifying_events → report_ready → completing_evidence → complete`, with explicit failed/interrupted/cancelled branches. Evidence items and report persistence have their own states. Store wall-clock timestamps for restart recovery and source presentation timestamps for all event rules.

## Ordered implementation plan

Each row is a reviewable change set. Keep the old behavior available behind a short-lived feature flag where rollout risk warrants it. Remove migration flags after verification.

| Step | Deliverable | Findings | Completion gate |
|---|---|---|---|
| 0 | Capture baseline configuration/model hashes; add lifecycle and proxy integration fixtures; include `server-local.ts` in checks | F15 | Reproducible tests for normal completion, auth, lost connection, and restart/save failure |
| 1 | Close public API bypass; unify production entry point and remove demo exposure | F01, F13 | Proxy auth matrix passes; normal upload/portrait/events flows still work |
| 2 | Persist jobs and artifact metadata; worker lease, startup reconciliation, durable save/outbox workflow | F02, F03, F14 | Frontend/backend restart tests, DB outage retry, exactly-once ledger effects; existing reports preserved |
| 3 | Native compact report contract; separate paged frame data and evidence stages; typed client lifecycle | F04, F05, F09 | Summary does not read full frames; report is available while evidence is pending; no indefinite saving |
| 4 | Fix upload expiry; idempotent chunks, checksums and upload resume | F08 | Long/interrupted uploads resume; whole-upload barrier remains intact |
| 5 | Remove unused JPEG encoding and benchmark source-based evidence extraction/reuse | F07 | Native preview encodes no JPEGs by default; final clip windows and event parity pass |
| 6 | Instrument and optimize actual detector/runtime costs; evaluate suitable acceleration | F06, F10 | Measured server benchmark improves without event/identity regression; honest capability display |
| 7 | Ledger sequences, indexed relationships/deduplication, SQL summaries and transactional member lifecycle | F11, F12 | Disposable-DB concurrency tests and measured large-ledger query budgets pass |
| 8 | Extract modules, remove proven-unused code, lock builds, automate CI/deployment checks, reconcile documentation/assets | F13, F15 | Clean supported install/redeploy, rollback drill, source/production checks pass |

Steps 0–3 should precede a larger performance rewrite: faster processing is not sufficient if reports can still disappear. Start profiling and collecting server capability data alongside those steps. This plan estimates work by dependency and risk; calendar estimates need the actual deployment benchmark and migration constraints.

### Concrete module boundaries

Extract `Evaluation.tsx` into a run controller, upload control, calibration editor, native playback/overlay view, report viewer and evidence status components. Keep a typed run state machine shared by the UI and recovery logic.

Extract Python orchestration into job/storage API, decoder, model runtime, tracker adapter, event rules, appearance/identity verification, report serializer and evidence tasks. Initially move existing implementations intact. Changing thresholds, tracking cadence or attribution is a separate experiment with separate acceptance.

Split server actions by members, events/ledger, settings, runs and reports. Make database transactions and artifact operations explicit. Generate or centrally maintain versioned request/response schemas instead of relying on optional fields to infer server capabilities.

## Performance and correctness acceptance

The following are proposed engineering gates, not achieved performance claims:

1. **Upload:** starts inference only after complete validated upload; retry/resume avoids resending committed bytes. Benchmark against a raw upload through the same proxy and connection.
2. **Playback:** original file plays at 1× using native decoding; measure presented/dropped frames in the browser. Overlays are drawn only at matching analysed timestamps. Independent playback must not be advertised as real-time full-frame inference.
3. **Inference:** report effective analysed fps and real-time factor per mode. At 5 samples/sec, real-time processing needs average complete sample work below 200 ms, including competing work. Detector execution on every 30 fps source frame requires roughly 33 ms per frame on average plus capacity for event/evidence work. Measure actual source fps and p95 stalls; do not promise this on the current CPU server.
4. **Summary:** proposed budget of 100 KiB for the representative nine-minute fixture, fetched without full frame detail. Set latency gates on the agreed server/network baseline; an internal ready summary should not wait for clip encoding.
5. **Events:** unchanged source-time holds, grace, return attribution, ambiguity handling, scoring and operator confirmation. Preserve the prohibition on the revoked B3 +1 rule. Compare known reviewed fixtures as well as canonical outputs; do not bless historical false positives just to keep a test green.
6. **Evidence:** every expected event has a playable attachment or explicit pending/failed status with retry; a playable URL and correct event coverage are both required. Test clip seek/range behavior through the actual proxy.
7. **Recovery:** restart services at upload, inference, report, encoding and saving boundaries; preserve committed reports/media and prevent duplicate points. Keep background work independent of page/tab lifetime.
8. **Resources:** measure peak RSS, temporary disk, CPU quota utilization, upload throughput, per-model inference time, JSON size/parse cost, DB query time and evidence queue age. Run sustained/multiple-operator tests before adding worker concurrency.

Model/provider/precision changes must pass both inference-output tolerances and event-level checks. A faster detector with different missed pickups or switched identities is not an accepted optimization.

## Rollout and verification checklist

- Back up PostgreSQL and media together. Test restore in a disposable environment before schema changes.
- Use additive/versioned migrations first. Preserve run keys, event IDs, historical confirmation and model/calibration provenance.
- Drain active jobs before deploying changes that cannot yet survive a restart. Once durable lifecycle support exists, exercise the interruption contract explicitly.
- Run both real fixtures (`test.webm`, `test2.webm`) on the actual server with fixed configurations. Record cold/warm runs separately and retain timings/event comparisons. Test native playback, authenticated report fetch and clip playback through Caddy/cPanel.
- Use a disposable PostgreSQL database for migration, deletion/confirmation races, idempotency and outage recovery. Never point destructive tests at the operator database.
- Roll back application code using a known versioned release while keeping additive schemas/artifacts readable. Do not roll back by deleting new ledger entries or resetting production data.

### Baseline commands used

From the repository root:

```bash
.venv-native/bin/python -m unittest discover -s verification/video_api -p 'test_*.py'
.venv-native/bin/python -m unittest discover -s verification/single-pipeline -p 'test_*.py'
.venv-native/bin/python -m unittest discover -s verification/identity-events-20261208 -p 'test_*.py'
.venv-native/bin/python -m unittest discover -s verification/deploy -p 'test_*.py'
```

From `console-build`:

```bash
bun test client/tests server/tests/analysisBackground.test.ts server/tests/memberPortraits.test.ts
audit_ts_dir=$(mktemp -d)
./node_modules/.bin/tsc --noEmit -p client/tsconfig.json --tsBuildInfoFile "$audit_ts_dir/client.tsbuildinfo"
./node_modules/.bin/tsc --noEmit -p server/tsconfig.json --tsBuildInfoFile "$audit_ts_dir/server.tsbuildinfo"
```

Additional isolated probes used the native FastAPI `TestClient`, temporary `Job` objects and a patched model path. Results: native health/cache routes accepted unauthenticated calls; portrait input reached validation; a 121-second-old uploading job with current activity was expired; an acknowledged range replay returned 409; missing required model path still returned healthy. These probes did not access the operator DB or mutate the deployed server. The legacy app import could not be exercised in the native environment because `python-multipart` was absent; its Docker route exposure is established by source/config inspection.

The local profile called `process_video('test-clips/test.webm', Config(sampleFps=5, end=4, evidence=False), preview=collector)` twice, profiling the warm run and counting emitted JPEG bytes. Full run accuracy, evidence encoding cost and deployed throughput remain separate validation tasks.
