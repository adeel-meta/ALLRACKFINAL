# Supported ALL RACK runtime

The React operator console is served by Bun. All public API routes go through Bun's operator session check. The Python `native_app` service is internal and is the same entry point locally and in Docker. `backend/app.py` and `backend/static/` are retained historical prototypes, excluded from the production image.

## Video lifecycle

Upload the complete source, then analyse it. Deferred uploads support disjoint committed ranges and retry. The browser compares source metadata and a sampled fingerprint when resuming; this detects accidental file changes and is not a cryptographic authenticity guarantee. Repeated committed ranges are compared byte-for-byte. Optional `X-Chunk-SHA256` checksums are verified by Python.

Native video playback runs at 1× using the original file. Inference timing is independent. Boxes appear only near analysed timestamps. Model inference is CPU-bound; full-source-frame inference is not promised to run in real time on a CPU server.

Python records jobs under `outputs/video-jobs`, mounted persistently in Docker. Bun records save supervisors under `console-export/data/analysis-jobs`. Back up these directories along with the existing ledger and media. A single Python worker process holds the job-directory lease; do not start multiple Uvicorn workers against it.

Restarted uploads retain committed ranges. Restarted inference is marked interrupted and can rerun the retained source using **Retry saved video**; tracker state is not resumed mid-video. A retry uses the original model manifest. Completed reports remain retrievable after restart. **Retry server save** retries missing event encodes from the verified report windows and retained source, without rerunning the detector or altering event scores; successfully saved clips are retained. Bun restores unfinished report/clip saves using the existing run/event idempotency keys.

Upload expiry uses last activity (24 hours); terminal jobs expire after 48 hours, or when explicitly released. At most 12 retained Python jobs are allowed. New work does not silently evict old reports. The PostgreSQL ledger and copied event clips have separate retention and are not deleted by job expiry.

Stages distinguish frame analysis, event verification, report availability and evidence finalization. `/result?view=summary` and `/report?view=summary` return persisted compact documents. Full frame details remain explicitly downloadable. Clips support byte-range requests for playback and seeking.

Native playback requests no JPEG previews by default. Legacy consumers can set `previewJpeg:true`. For complete uploads, live evidence encodes requested event windows directly from the source; continuous segment encoding is retained only for the legacy partial-upload mode. Event/scoring rules and verification requirements remain unchanged.

## Running and deploying

Locally, use `bash start-console.sh` (console port 8000, internal Python port 8001). Build portable artifacts using `bash console-build/deploy-client.sh`. Docker builds directly from source and does not require a separate host-side Bun build.

On cPanel with Docker-capable server access, use `bash deploy/cpanel/redeploy.sh`. The script refuses to redeploy when it cannot verify that current analysis/upload has finished. Backend readiness checks mandatory model files, FFmpeg/FFprobe and writable storage. Docker starts the frontend only after backend readiness.

Set `ALLRACK_CADDY_PUBLISH` in `.env` instead of editing Compose port mappings. Direct port 18082 uses HTTP. Route public production traffic through the cPanel HTTPS proxy; backend readiness/authentication fixes do not create a TLS certificate.

CPU inference defaults to up to four available/quota-permitted threads. `ALLRACK_INFERENCE_THREADS` can override it within available CPU limits. Benchmark on the actual host before changing it. A local warm equipment-model diagnostic found four threads faster than one or two, so the default was retained. No server throughput claim follows from that measurement.

## Verification

`bun run typecheck` in `console-build` includes the production `server-local.ts` entry point. Run client/server tests against a disposable PostgreSQL database ending in `_test`; the integration suite deletes that database's console schema. Never use the operator database for these tests.

The GitHub verification workflow runs the client/server suites, runtime typechecks, and Python API/rule/identity tests. Pinned direct Python dependencies and Bun/Torch versions track the locally tested toolchain; transitive dependency/image digest locking can be added as a separate release-hardening step.

For the opt-in real-model HTTP/restart smoke test, set `TEST_DATABASE_URL` to a disposable database ending in `_test`, then run `.venv-native/bin/python verification/runtime/smoke.py`. It uses loopback ports 18330/18331 and the first four seconds of `test-clips/test.webm`; it never contacts the deployment. Diagnostic artifacts are written to a new temporary directory. Ports must be free.

Older, non-durable jobs cannot be reconstructed after their original backend is stopped. Finish and save an existing deployed run before installing this release. See [verification and remaining work](REFACTOR_VERIFICATION.md) for tested scope and deployment limits.
