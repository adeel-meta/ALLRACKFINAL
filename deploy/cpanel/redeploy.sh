#!/usr/bin/env bash
# Pull latest main and rebuild Docker services (keeps existing .env and Postgres data).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
cd "$ROOT"

if [[ ! -f .env ]]; then
  echo "Missing .env — run: bash deploy/cpanel/bootstrap-server.sh init EMAIL PASSWORD" >&2
  exit 1
fi

if command -v git >/dev/null && [[ -d .git ]]; then
  branch="$(git rev-parse --abbrev-ref HEAD)"
  if [[ "$branch" == main ]]; then
    echo "Pulling latest origin/main…"
    git pull --ff-only origin main
  else
    echo "On branch $branch — skipping git pull (checkout main to auto-pull)."
  fi
fi

if [[ -f console-build/deploy-client.sh ]] && command -v bun >/dev/null; then
  echo "Building operator console bundle…"
  bash console-build/deploy-client.sh
fi

# Do not interrupt a run from a pre-durable release or a source upload.
if docker compose ps --status running --services | grep -qx backend; then
  if ! docker compose exec -T backend python -c 'import json,urllib.request; data=json.load(urllib.request.urlopen("http://127.0.0.1:8000/api/video-analysis/active-job",timeout=10)); raise SystemExit(1 if data.get("job") else 0)'; then
    echo "An analysis/upload is active, or its status cannot be checked. Finish/save it before redeploying." >&2
    exit 1
  fi
fi

echo "Rebuilding and starting stack…"
docker compose --profile postgres up -d --build
# Caddy's bind-mounted file can change without Compose detecting a service change.
docker compose up -d --no-deps --force-recreate caddy
docker compose ps

if command -v curl >/dev/null; then
  code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:18082/ || echo 000)"
  echo "Caddy http://127.0.0.1:18082/ → HTTP $code"
  code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:18082/api/video-analysis/active-job || echo 000)"
  if [[ "$code" != 401 ]]; then
    echo "Analysis routing check failed: expected HTTP 401 from the operator console, got $code." >&2
    echo "Check: docker compose logs --tail=50 frontend backend caddy" >&2
    exit 1
  fi
fi

if [[ -x deploy/cpanel/fix-operator-login.sh ]]; then
  bash deploy/cpanel/fix-operator-login.sh || true
fi

echo "Redeploy finished. Open your public URL (or http://127.0.0.1:18082 locally)."
