#!/usr/bin/env bash
# Recreate the frontend and verify its configured operator credentials once.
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
echo "Recreating frontend + caddy (operator login from .env)…"
docker compose up -d --build --force-recreate frontend caddy
origin="http://127.0.0.1:18082"
# Wait for the route with GET. POST only once: failed credential attempts are
# rate limited and repeated checks can hide the original error.
ready=false
for attempt in {1..15}; do
  if curl -fsS --max-time 5 "$origin/operator/session" >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 2
done
if [[ "$ready" != true ]]; then
  echo "Operator session route did not become ready on $origin" >&2
  exit 1
fi

# Use the effective frontend environment. The password stays inside the
# container and is never included in shell arguments or diagnostic output.
docker compose exec -T frontend bun -e '
  const email = process.env.ALLRACK_OPERATOR_EMAIL?.trim();
  const password = process.env.ALLRACK_OPERATOR_PASSWORD?.trim();
  if (!email || !password) {
    console.error("Operator credentials are missing from the frontend environment.");
    process.exit(1);
  }
  const origin = "http://caddy:18082";
  const response = await fetch(origin + "/operator/session", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ email, password }),
  });
  if (response.ok && (await response.json()).authenticated === true) {
    console.log("Operator login OK through caddy.");
  } else {
    console.error(`Operator login failed through caddy: HTTP ${response.status}`);
    process.exit(1);
  }
'
