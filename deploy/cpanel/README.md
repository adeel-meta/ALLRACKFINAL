See [the current runtime and recovery contract](../../docs/RUNTIME.md). Finish/save an active run before upgrading from an older release. The backend image now uses `native_app`, and all public `/api` routes pass through authenticated Bun.

# Deploy ALL Rack on cPanel

This stack is **not suitable for typical shared cPanel** (no SSH, no Docker, MySQL-only, no long-running Bun/Python). Use a **VPS or dedicated server with cPanel + SSH**, at least **4 GB RAM** and **20 GB disk** for models and job output.

Recommended path: **Docker Compose on the server**, then put **Apache/nginx** (cPanel) in front on `127.0.0.1:18082`.

## What you are deploying

| Piece | Role |
|-------|------|
| `frontend` (Bun) | Operator console UI + PostgreSQL-backed API |
| `backend` (Python/FastAPI) | Video inference (FFmpeg, ONNX, Ultralytics) |
| `postgres` | `allrack` database, schema `operator_console` |
| `caddy` | Entrypoint on port **18082**. Public requests go through the operator console, which checks the session on API calls. |

## 1. Build the upload package (on your PC)

```bash
cd /path/to/all-rack
bash console-build/deploy-client.sh
bash deploy/cpanel/package-for-upload.sh
```

Upload the generated `all-rack-cpanel-*.tar.gz` via **cPanel → File Manager** or `scp`.
The packaging script uses Python 3.11 or newer to verify the model manifest.
The tarball includes the Docker build inputs, saved CAM 04 zones, and the
model files required for analysis, including Person detail. Pass a destination
path to the script to write the package directly to a separate drive.

## 2. Server prerequisites

SSH into the server as your cPanel user.

- **Docker** and **Docker Compose** v2 (`docker compose version`). Many cPanel VPS images include Docker; if not, ask the host or install via their docs.
- **FFmpeg** is inside the backend image; no separate cPanel install required for Docker deploy.

## 3. Git clone on the server (first time)

```bash
git clone https://github.com/adeel-meta/ALLRACKFINAL.git ~/all-rack
cd ~/all-rack
bash deploy/cpanel/bootstrap-server.sh all admin@yourdomain.com 'YOUR_OPERATOR_PASSWORD'
```

That creates `.env` with the operator password you supplied and a random
Postgres password, runs the optional migration, then starts the stack.
Later deployments keep the existing `.env` and operator password.

Manual `.env` instead:

```bash
mkdir -p ~/all-rack && cd ~/all-rack
tar -xzf ~/all-rack-cpanel-*.tar.gz --strip-components=0
cp deploy/cpanel/env.production.example .env
chmod 600 .env
nano .env   # set POSTGRES_PASSWORD, DATABASE_URL, operator email/password
```

For Docker, set:

```dotenv
DATABASE_URL=postgresql://allrack:YOUR_POSTGRES_PASSWORD@postgres:5432/allrack
```

Docker Compose reads `.env` automatically. Do not source it in the shell;
operator passwords may contain characters with shell meanings.

## 4. PostgreSQL data

**Option A — Compose Postgres (simplest on VPS)**

```bash
docker compose --profile postgres up -d postgres
# wait until: docker compose ps shows postgres healthy

# One-time schema + data (needs console-export/data/console.db on the server,
# or copy console.db from your PC before packaging):
python3 -m venv .venv-migrate
.venv-migrate/bin/pip install -q psycopg2-binary
export DATABASE_URL=postgresql://allrack:YOUR_POSTGRES_PASSWORD@127.0.0.1:5433/allrack
.venv-migrate/bin/python scripts/allrack-postgres.py stage
```

Compose maps Postgres to **127.0.0.1:5433** on the host (`docker-compose.yml`). Use that port in `DATABASE_URL` for `stage` on the host; use `postgres:5432` inside containers.

If you have no SQLite seed, copy `console-export/data/console.db` from your dev machine (or restore `allrack-console.dump` created locally with `python3 scripts/allrack-postgres.py dump`) before `stage`.

**Option B — cPanel PostgreSQL**

1. cPanel → **PostgreSQL Databases** → create DB + user, grant all privileges.
2. Set `DATABASE_URL` to the host/port/username cPanel shows (often `127.0.0.1`).
3. Run migration from a machine that can reach the DB, or SSH with Python 3 + `psycopg2-binary` and run `python3 scripts/allrack-postgres.py stage` with `DATABASE_URL` exported.

## 5. Start the application

```bash
cd ~/all-rack
docker compose --profile postgres up -d --build
docker compose ps
curl -sS -o /dev/null -w "%{http_code}\n" http://127.0.0.1:18082/
```

Sign in at `https://your-subdomain` with `ALLRACK_OPERATOR_EMAIL` / `ALLRACK_OPERATOR_PASSWORD`.

Reset operator login after deploy (cPanel **Terminal** on the server):

```bash
cd ~/all-rack
bash deploy/cpanel/bootstrap-server.sh set-operator YOUR_EMAIL 'YOUR_OPERATOR_PASSWORD'
```

(`set-operator.sh` is the same command as a shortcut.) Then sign in at your console URL with that email and password.

Persisted data:

- Postgres volume `postgres_data` (compose)
- `console-export/data/` (clips, member photos) — back up with the DB

## 6. Public URL (cPanel)

Default compose maps **127.0.0.1:18082** only (Apache proxy). If you previously used **`https://subdomain:18082`** directly, add `ALLRACK_CADDY_PUBLISH=18082` to `.env` and recreate `caddy`.

1. Create subdomain `console.yourdomain.com` in cPanel.
2. Configure reverse proxy to `http://127.0.0.1:18082/` using your host’s **Application Manager** or WHM **Apache Include** — see `apache-reverse-proxy.conf.example`.
3. Enable **AutoSSL** for HTTPS.

Set in `.env` if cookie/proxy checks fail behind HTTPS:

```dotenv
CONSOLE_LOCAL_PROXY=1
```

After changing operator email or password in `.env`, **recreate** the frontend
and verify login. The script below writes the server `.env` and performs a
local login check without printing an explicit password:

```bash
bash deploy/cpanel/set-operator.sh adeel@allrack.io 'YourNewPassword'
```

## 7. Updates

### GitHub Actions builds and cPanel deployment

Pushes to `main` run the tests, publish the backend and frontend images to GitHub Container Registry, and start an isolated Compose stack to verify that the published pair serves the homepage and protects the analysis API. Each image is tagged with the full Git commit. The Actions run summary lists the exact image digests used for deployment. Pull requests run verification without publishing or deploying.

To enable cPanel deployment once:

1. Keep the existing checkout at `~/all-rack` on `main`. Keep the production `.env`, footage, and Compose volumes in place. For direct public HTTP access, put `ALLRACK_CADDY_PUBLISH=18082` in `.env` and move any local port edit out of `docker-compose.yml`. Keep tracked files clean so the deploy can fast-forward.
2. Authorize a dedicated SSH key for the cPanel account that can run Docker. In the repository’s **Settings → Environments**, create `cpanel`. Set environment variables `CPANEL_SSH_HOST`, `CPANEL_SSH_USER`, and optionally `CPANEL_SSH_PORT` (default `22`). Add the private key as `CPANEL_SSH_KEY` and the server’s verified `known_hosts` entry as `CPANEL_SSH_KNOWN_HOSTS`. For a nonstandard port, the entry starts with `[hostname]:port`. Verify the fingerprint via your host’s console or administrator before saving it. Keep the private key in GitHub Secrets.
3. If the GHCR packages are private, sign in on cPanel as the deployment user with a GitHub token that has `read:packages` and access to both packages. Use `docker login ghcr.io -u YOUR_GITHUB_USERNAME` and enter the token at the password prompt.
4. Set the **repository variable** `CPANEL_AUTO_DEPLOY` to `true` under **Settings → Secrets and variables → Actions → Variables**. Restrict the `cpanel` environment to `main`. Run **Verify, build and deploy ALL Rack** from the Actions tab once, or push the next change to `main`.

The deploy job downloads the verified image digests rather than building on cPanel. It waits for active inference and marked-video exports, keeps the database volume and retained jobs, and verifies Caddy after the update. A failed health check tries the previous container images if both were running before the update. That recovery uses the current server configuration, model files and database, so it is an image rollback rather than a database rollback. Deployment skips a superseded commit. If a run is still active after four hours, re-run the workflow once the console is idle.

### Manual update

```bash
cd ~/all-rack
# upload new tarball, extract over tree (keep .env and console-export/data)
docker compose --profile postgres up -d --build
docker compose up -d --no-deps --force-recreate caddy
```

Check the analysis route without signing in. It should return `401` from the operator console. A Python `404` or a `200` from `/api/video-analysis/health` without signing in indicates that the public analysis routes are still bypassing the console.

```bash
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:18082/api/video-analysis/active-job
```

For a signed-in deployment check, run a CAM 04 clip with a known pickup or return and Fast scan off. Switch to **Events** while the run is still active. A pickup or return with enough evidence should appear with a playable clip before the full report. After the run, confirm the report appears in **Previous Runs** and the final video plays from the same event row after reloading the page.

## Troubleshooting

| Symptom | Check |
|---------|--------|
| **Operator credentials did not match** | Server password is whatever is in **server** `.env`, not your laptop. Run `bash deploy/cpanel/set-operator.sh YOUR_EMAIL 'YOUR_PASSWORD'` on the server, then sign in with that exact pair. `init` / `all` require your chosen operator password on first setup; later deployments preserve it. |
| Console won’t start | `docker compose logs frontend` — almost always `DATABASE_URL` or Postgres down |
| 502 from subdomain | Apache proxy target must be `127.0.0.1:18082`; `docker compose ps` |
| Video analysis fails | `docker compose logs backend`; need RAM; first run downloads Torch CPU wheels inside image |
| A video job is already active and the tab shows no run | Open **Evaluation** to see the server job, even without a video selected. Review its progress or choose **Stop server job**. Update the frontend, backend, and Caddy together to make these signed-in controls available. |
| Browser loses the connection while analysis is running or results are downloading | Keep the video open and use **Resume analysis** when offered. This reconnects to the same server job. Check `docker compose logs --since 20m backend frontend caddy` for a Python failure, proxy timeout, or container restart. |
| An Event Log video is missing after its analysis job expires | Open the event and use **Attach original video** with the same source file. Keep the tab visible. The browser restores the saved excerpts and uploads the event clip. |
| Upload too large | Use `package-for-upload.sh`; upload via `scp`/SFTP instead of File Manager |

## Non-Docker fallback (advanced)

Requires manual install of **Bun**, **Python 3.12+** venv with `backend/requirements-native.txt`, **PostgreSQL**, and **FFmpeg** on the VPS. Run `bash start-console.sh` under a process supervisor (systemd, `screen`). This mirrors local dev; Docker is strongly preferred on cPanel.
