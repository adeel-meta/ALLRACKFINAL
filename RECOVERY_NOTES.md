# All Rack local recovery log

Keep this log in `/home/waisf/Desktop/rack/all-rack` and update it after each work session. Record the change, how it was checked, and what remains. Leave credentials and `.env` values out of this file.

## Recovered starting point

- `all-rack-full-20261204.zip` restored 4,359 entries, including training data, weights, outputs, and backend and console snapshots. The recovered workspace is the source of truth. The user dropped the Git and remote deployment steps.
- Use `console-build/server-local.ts` for the Operator Console and `console-export/dist/` for its built UI. Console state and clips stay in `console-export/data/`. The separate FastAPI entry point is `backend/app.py`.

## Completed locally

- Added the native inference router at `backend/native_infer.py` and wired it into the recovered FastAPI app. The create route checks the same cache as `/has` before reading the body. A disconnect returns 200 if the session is cached or 400 otherwise. GET and POST `/api/calibration` return `{}`.
- Added the ORT bridge and API proxy to the Bun console. The bridge checks `/has` before upload, shares an in-flight create by model hash, and uses one WASM attempt per model in the current page after a native failure. A browser loaded via an insecure origin without Web Crypto uses the original WASM loader.
- Kept `dumbbell-v3.onnx` out of console startup. Backend evaluation uses cam04 by default and loads the separate carrying model only with form field `carrying=true` or script flag `--carry-model`. The recovered Live Lab still uses its existing carried-equipment logic and has no separate v3 selector.
- New console databases initialize the settings without sample members, events, or daily KPIs. Existing SQLite data is preserved.
- Added local Docker Compose, build files, and Caddy routing. Caddy serves the console on 18082 and forwards `/api/*` to FastAPI. The backend is available on loopback port 8001 and the console on 3001. The isolated PostgreSQL service on loopback port 5433 has a health check and persistent volume. The recovered console still uses SQLite.

## Models and verification

- Cam04 measures 81,712,564 bytes across its parts and matches the documented MD5 `e7595a80d3ab75c32e2b6d051e080e58`. ReID measures 9,873,245 bytes.
- The recovered YOLOv8n measures 12,824,164 bytes and its part 01 measures 4,824,164 bytes. Its combined MD5 matches the documented export, `54b97ac9dd7e9b5abfff2ff0bd642ab5`, and the current console expects this size. This is two bytes below the original deployment target. Preserve the intact recovered copy until the target export is available.
- Compose configuration, Bun bundles, shell syntax, and Python compilation passed. The Bun handler served the console and bridge, initialized a temporary database without sample KPIs, and forwarded an API request with a stubbed upstream.
- Isolated checks covered a cache hit without reading the body, disconnect on a cache miss, a cache entry arriving during a disconnect, calibration's empty response, and one WASM attempt across concurrent browser loads after one failed POST.
- A live stack run remains pending. The sandbox denied the Docker socket and local Bun listener. PyPI DNS failed, so the FastAPI and ONNX checks used isolated handler tests and no actual native inference run was verified.

## Run on this machine

From the project directory in a terminal with Docker access:

```bash
read -rsp 'Local PostgreSQL password: ' POSTGRES_PASSWORD
export POSTGRES_PASSWORD
printf '\n'
docker compose -p allrack up -d --build
```

Open `http://localhost:18082`. Use `docker compose -p allrack ps` to check the services and `curl --fail http://localhost:18082/api/calibration` to check API routing. This recovered console is intended for trusted local use. The Compose Caddy port is published on all interfaces as originally requested.

For just the console, run `bash start-console.sh` and open `http://localhost:8000`. The launcher now defaults to the user's port 8000 and honors an explicit `CONSOLE_PORT`. The default API upstream is `http://127.0.0.1:8001`. The browser can use WASM for model inference when that upstream is unavailable.

## Live Lab speed work

- Keep the Live Lab at 1 fps. Source changes in `console-build/client/src/Evaluation.tsx` avoid building model tensors for reused frames and limit preview video seeks to one in flight and at most one per second. The frame sampling and scoring rules are unchanged. These changes are staged in source. The client bundle and running console were left in place.
- `scripts/profile_lab_video.cjs` can profile the recovered models against a video without accessing the event database. On the 3:46 `test.webm`, the isolated 1 fps WASM run reached 60 samples in 166.9 seconds with two samples reused. That pace misses the five-minute target. The user confirmed 1 fps and asked to stop testing. The run was stopped, and there is no full-clip timing or verified return result.

## Event video saving

- Source changes make completed Lab runs save TAKE, scored RETURN, and scored MISSING proposals automatically to the shared console event ledger. TAKE has zero points. Each proposal remains pending operator review. The detection and scoring algorithm is unchanged, and these changes do not establish that a detected return happened.
- Chose short context clips, three seconds before and after the carrying transition, clamped to the source duration. A MISSING clip shows the expiry time. This avoids replaying an entire grace period for each event. Video is recorded from the actual source without painting a stale inference overlay over it. Full take-to-return footage is no longer the saved clip format.
- The Lab checks the upload response and retrieves the saved video headers before reporting success. Failed uploads show an error and can be retried while the Lab and source video stay open. Saved event IDs and recorded clip blobs are retained for that retry. Event batches have persistent request IDs to prevent duplicated rows when a save response is lost.
- Server changes add the `live_event_batches` table when the console starts, write uploads through a temporary file, reject empty or invalid WebM headers and unknown event IDs, then link the completed file to the event. Video serving supports HEAD and browser range requests. Files live under `console-export/data/clips/` and the records use `console-export/data/console.db`.
- Event Log uses the recorded clip filename, shows an explicit missing/playback error instead of a stock image, and keeps confirmation disabled when video is unavailable. New Lab proposals require an attached video before server-side confirmation.
- The client compiled successfully to `console-build/client/event-video-release/` (`main-ys9eas0m.js`, `main-34b5rrc3.css`) and the server compiled to `console-build/event-video-server/server.js`. Both remain staged. Activation requires deploying the matching client and restarting the console server from `console-build/server-local.ts` with `CONSOLE_PORT=8000`. Do not run the compiled diagnostic server bundle from its staged directory because server paths are based on its source location. The existing meeting console must be kept available until a restart is appropriate.
- No further video tests or event database writes were performed for this change, at the user's request. End-to-end recording, playback, and timing remain unverified.

## 7 Dec report fixes

- Live Lab now defaults to a full 1 fps analysis. The local console can stage the source once and stream sequential FFmpeg samples. Browser seek fallback checks completion and aborts on a missing frame. Run logs separate capture, rack, person, ReID and rule evaluation timings. Fast scan results identify reused detections and are excluded from evidence saving.
- The marked export renders source video and timestamped marks offline on the PC. The fallback refuses downloads after a missed frame interval or a hidden tab. Event video boundaries follow the matching pickup through the observed rerack or grace expiry, clipped to the available source. Unresolved events retain only available footage. Slot numbers are one-based in new exports and operator labels. Internal slot indices stay zero-based.
- The approved ONNX files share one hash manifest. The native service attaches them before browser downloads when possible. Rack and person can share the same prepared tensor. ReID skips mirror crops and batches the rest. Verified identical single and batched ReID output for a three-crop fixture. Simultaneously observed tracks cannot merge, including through an intermediate track.
- Console actions, evidence, and media routes require an operator session. Set `ALLRACK_OPERATOR_EMAIL` and `ALLRACK_OPERATOR_PASSWORD` for a configured login. The local launcher permits sign-in on loopback when no password is configured. Compose publishes Caddy to loopback, builds the UI from source, and makes the unused PostgreSQL service opt-in with the `postgres` profile. The main console uses SQLite.
- Isolated verification of the new media handler on `test.webm` read 227 samples in 15.39 seconds including source staging. The full 1280×800 offline encode used diagnostic marks and produced 5,654 frames at 25 fps, 226.160-second duration, and a maximum adjacent frame gap of 40 ms. Its runtime was 146.06 seconds. A source cut at 26–35 seconds measured 9.000 seconds. These media timings exclude model inference.
- A separate 0–75 second replay used fresh rack and person ONNX detections with IoU-only attribution. With overlap protection enabled it reported no confirmed TAKE or RETURN. It still missed the real 26–28 second pair pickup. Exact physical slots, identity accuracy on the full video, and the five-minute end-to-end target remain unverified. No proposed result or synthetic event was written to the operator ledger. The browser listener remained blocked by the execution sandbox.
