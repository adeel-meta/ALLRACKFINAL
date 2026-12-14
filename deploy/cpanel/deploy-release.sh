#!/usr/bin/env bash
# Deploy the exact pair of Docker images verified by GitHub Actions.
set -euo pipefail

revision=${1:-}
backend_image=${2:-}
frontend_image=${3:-}
if ! [[ "$revision" =~ ^[0-9a-f]{40}$ &&
        "$backend_image" =~ ^ghcr\.io/[a-z0-9._/-]+-backend@sha256:[0-9a-f]{64}$ &&
        "$frontend_image" =~ ^ghcr\.io/[a-z0-9._/-]+-frontend@sha256:[0-9a-f]{64}$ ]]; then
  echo 'Usage: deploy-release.sh COMMIT BACKEND_IMAGE@sha256:DIGEST FRONTEND_IMAGE@sha256:DIGEST' >&2
  exit 2
fi
cd "${ALLRACK_CHECKOUT_DIR:-$HOME/all-rack}"
test -f .env
if [[ $(git branch --show-current) != main ]] || ! git diff --quiet HEAD --; then
  echo 'The server checkout must be on main with no tracked edits. Put the port override in .env.' >&2
  exit 1
fi
exec 9>"$(git rev-parse --git-path allrack-deploy.lock)"
if ! flock -n 9; then
  echo 'A release is already being deployed.' >&2
  exit 1
fi

latest_revision() {
  git ls-remote --exit-code origin refs/heads/main | cut -f 1
}
latest=$(latest_revision)
if [[ "$latest" != "$revision" ]]; then
  echo "Skipping superseded release $revision."
  exit 0
fi

# Check both kinds of CPU jobs without depending on ports published to the host.
work_status() {
  local running
  running=$(docker compose ps --status running --services backend) || return 1
  if [[ -z "$running" ]]; then
    echo idle
    return
  fi
  docker compose exec -T backend python -c '
import json
from urllib.request import urlopen
from backend.job_store import directory
with urlopen("http://127.0.0.1:8000/api/video-analysis/active-job", timeout=8) as response:
    active = json.load(response)["job"]
if active:
    print("busy")
else:
    for path in directory().glob("*/job.json"):
        try:
            state = json.loads(path.read_text()).get("marked_export", {}).get("status")
        except FileNotFoundError:
            continue
        if state in ("queued", "encoding"):
            print("busy")
            break
    else:
        print("idle")
' </dev/null
}

# Check the registry and pull images before changing the running stack.
docker pull "$backend_image" </dev/null
docker pull "$frontend_image" </dev/null
git fetch --no-tags origin main
if [[ $(git rev-parse FETCH_HEAD) != "$revision" ]]; then
  echo "Skipping superseded release $revision."
  exit 0
fi

deadline=$((SECONDS + 14400))
while true; do
  status=$(work_status) || { echo 'Could not verify active jobs. Deployment stopped.' >&2; exit 1; }
  if [[ "$status" == idle ]]; then break; fi
  if [[ "$status" != busy || $SECONDS -ge $deadline ]]; then
    echo 'Analysis or video export is still active. Re-run the workflow when it finishes.' >&2
    exit 1
  fi
  echo 'Waiting for analysis or marked-video export to finish.'
  sleep 30
  latest=$(latest_revision)
  if [[ "$latest" != "$revision" ]]; then
    echo "Skipping superseded release $revision."
    exit 0
  fi
done

git merge --ff-only "$revision"
export ALLRACK_BACKEND_IMAGE="$backend_image" ALLRACK_FRONTEND_IMAGE="$frontend_image"
compose=(docker compose -f docker-compose.yml -f deploy/cpanel/compose.images.yml)
previous_backend=$(docker compose ps -q backend)
previous_frontend=$(docker compose ps -q frontend)
if [[ -n "$previous_backend" && -n "$previous_frontend" ]]; then
  docker image tag "$(docker inspect --format '{{.Image}}' "$previous_backend")" all-rack-ci-backend:previous
  docker image tag "$(docker inspect --format '{{.Image}}' "$previous_frontend")" all-rack-ci-frontend:previous
fi

# Keep the cPanel PostgreSQL container and its existing volume.
"${compose[@]}" up -d --no-recreate --wait --wait-timeout 90 postgres </dev/null
if [[ $(work_status) != idle ]]; then
  echo 'A job started before the restart. Re-run this workflow when it finishes.' >&2
  exit 1
fi

restart_services() {
  "${compose[@]}" up -d --no-build --pull never --wait --wait-timeout 180 backend frontend </dev/null &&
    "${compose[@]}" up -d --no-deps --force-recreate caddy </dev/null &&
    bash deploy/cpanel/check-console.sh
}
if restart_services; then
  printf 'Deployed %s\n' "$revision"
  "${compose[@]}" ps
else
  "${compose[@]}" ps -a
  "${compose[@]}" logs --tail=30 backend frontend caddy
  if [[ -n "$previous_backend" && -n "$previous_frontend" ]]; then
    echo 'The release did not pass its health checks. Restoring the previous container images.' >&2
    export ALLRACK_BACKEND_IMAGE=all-rack-ci-backend:previous ALLRACK_FRONTEND_IMAGE=all-rack-ci-frontend:previous
    restart_services || echo 'Recovery health checks also failed. Inspect Compose logs on the server.' >&2
  fi
  exit 1
fi
