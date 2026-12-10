#!/usr/bin/env bash
# Recreate the Docker frontend so ALLRACK_OPERATOR_* from .env match sign-in.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
cd "$ROOT"
if [[ ! -f .env ]]; then
  echo "Missing $ROOT/.env — set ALLRACK_OPERATOR_EMAIL and ALLRACK_OPERATOR_PASSWORD there." >&2
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "Docker Compose is required on this host." >&2
  exit 1
fi
email="$(grep -E '^ALLRACK_OPERATOR_EMAIL=' .env | tail -1 | cut -d= -f2- | tr -d \"'\" | tr -d \"'\")"
pass="$(grep -E '^ALLRACK_OPERATOR_PASSWORD=' .env | tail -1 | cut -d= -f2- | tr -d \"'\" | tr -d \"'\")"
if [[ -z "$email" || -z "$pass" ]]; then
  echo "Set ALLRACK_OPERATOR_EMAIL and ALLRACK_OPERATOR_PASSWORD in .env" >&2
  exit 1
fi
echo "Recreating frontend + caddy (operator login from .env)…"
docker compose up -d --build --force-recreate frontend caddy
origin="http://127.0.0.1:18082"
body=""
for attempt in {1..15}; do
  body="$(curl -sS --max-time 5 -X POST "$origin/operator/session" \
    -H "Content-Type: application/json" -H "Origin: $origin" \
    -d "{\"email\":\"$email\",\"password\":$(python3 -c 'import json,sys; print(json.dumps(sys.argv[1]))' "$pass")}")" || body=""
  if [[ "$body" == *'"authenticated":true'* ]]; then
    echo "Operator login OK on $origin"
    echo "  email:    $email"
    exit 0
  fi
  sleep 2
done
echo "Login still failing. Frontend env:" >&2
docker compose exec -T frontend /usr/bin/env 2>/dev/null | grep '^ALLRACK_OPERATOR_' || true
echo "Last response: $body" >&2
exit 1