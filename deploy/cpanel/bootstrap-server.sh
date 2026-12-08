#!/usr/bin/env bash
# First-time or re-deploy on a VPS after: git clone .../ALLRACKFINAL.git ~/all-rack
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
cd "$ROOT"

usage() {
  echo "Usage: bash deploy/cpanel/bootstrap-server.sh [command] [options]" >&2
  echo "  init EMAIL PASSWORD Create .env with the chosen operator password" >&2
  echo "  set-operator EMAIL PASSWORD" >&2
  echo "                      Update operator login in .env, restart frontend, and verify sign-in" >&2
  echo "  migrate             Run SQLite → Postgres stage (needs console-export/data/console.db)" >&2
  echo "  up                  docker compose --profile postgres up -d --build" >&2
  echo "  all EMAIL PASSWORD  First deploy; later runs preserve the existing .env" >&2
  echo "Example: bash deploy/cpanel/bootstrap-server.sh all admin@yourdomain.com YOUR_PASSWORD" >&2
  echo "Example: bash deploy/cpanel/bootstrap-server.sh set-operator admin@yourdomain.com YOUR_PASSWORD" >&2
}

need_docker() {
  docker compose version >/dev/null
}

write_env() {
  local email="$1" ops_pass="$2"
  if [[ -f .env ]]; then
    echo ".env already exists — operator credentials are preserved." >&2
    return 1
  fi
  if [[ -z "$email" || -z "$ops_pass" ]]; then
    echo "Operator email and password are required; no random operator password will be generated." >&2
    return 2
  fi
  if ! command -v openssl >/dev/null; then
    echo "openssl is required to generate the database password." >&2
    return 1
  fi
  local pg_pass
  pg_pass="$(openssl rand -hex 16)"
  umask 077
  POSTGRES_PASS="$pg_pass" OPERATOR_EMAIL="$email" OPERATOR_PASS="$ops_pass" python3 - <<'PYENV'
import os
from pathlib import Path


def quote_env(value: str) -> str:
    if "\n" in value or "\r" in value:
        raise ValueError("Operator credentials must be a single line.")
    return "'" + value.replace("'", "\\'") + "'"


pg_pass = os.environ["POSTGRES_PASS"]
email = os.environ["OPERATOR_EMAIL"]
password = os.environ["OPERATOR_PASS"]
Path(".env").write_text(
    "POSTGRES_DB=allrack\n"
    "POSTGRES_USER=allrack\n"
    f"POSTGRES_PASSWORD={pg_pass}\n"
    f"DATABASE_URL=postgresql://allrack:{pg_pass}@postgres:5432/allrack\n"
    f"ALLRACK_OPERATOR_EMAIL={quote_env(email)}\n"
    f"ALLRACK_OPERATOR_PASSWORD={quote_env(password)}\n"
)
PYENV
  chmod 600 .env
  echo "Created .env (chmod 600)."
  echo "Operator sign-in email: $email"
  echo "Operator password: the value you supplied"
}

set_operator() {
  local email="${1:-}"
  local pass="${2:-}"
  if [[ -z "$email" || -z "$pass" ]]; then
    echo "Operator email and password are required; no random password will be generated." >&2
    return 2
  fi
  if [[ ! -f .env ]]; then
    echo "Missing .env — run: bash deploy/cpanel/bootstrap-server.sh init YOUR_EMAIL YOUR_PASSWORD" >&2
    exit 1
  fi
  OPERATOR_EMAIL="$email" OPERATOR_PASS="$pass" python3 - <<'PY'
import os
from pathlib import Path


def quote_env(value: str) -> str:
    # Compose treats single-quoted dotenv values literally, including $ and !.
    if "\n" in value or "\r" in value:
        raise ValueError("Operator credentials must be a single line.")
    return "'" + value.replace("'", "\\'") + "'"


email = os.environ["OPERATOR_EMAIL"]
password = os.environ["OPERATOR_PASS"]
path = Path(".env")
lines = path.read_text().splitlines()
keys = {
    "ALLRACK_OPERATOR_EMAIL": quote_env(email),
    "ALLRACK_OPERATOR_PASSWORD": quote_env(password),
}
seen = set()
out = []
for line in lines:
    matched = False
    for key, value in keys.items():
        if line.startswith(f"{key}="):
            out.append(f"{key}={value}")
            seen.add(key)
            matched = True
            break
    if not matched:
        out.append(line)
for key, value in keys.items():
    if key not in seen:
        out.append(f"{key}={value}")
path.write_text("\n".join(out) + "\n")
PY
  chmod 600 .env
  if docker compose version >/dev/null 2>&1; then
    docker compose up -d --force-recreate --no-deps frontend
    if command -v curl >/dev/null; then
      local body origin="http://127.0.0.1:18082" verified=false
      for attempt in {1..10}; do
        body="$(OPERATOR_EMAIL="$email" OPERATOR_PASS="$pass" python3 -c \
          'import json,os; print(json.dumps({"email":os.environ["OPERATOR_EMAIL"],"password":os.environ["OPERATOR_PASS"]}))' \
          | curl -sS --max-time 5 -X POST "$origin/operator/session" \
            -H "Content-Type: application/json" -H "Origin: $origin" --data-binary @-)" || body=""
        if [[ "$body" == *'"authenticated":true'* ]]; then
          verified=true
          break
        fi
        sleep 1
      done
      if [[ "$verified" != true ]]; then
        echo "Operator login check failed after frontend recreation. Check: docker compose logs --tail=30 frontend" >&2
        return 1
      fi
      echo "Operator login check on 127.0.0.1:18082: OK"
    fi
  else
    echo "Updated .env (Docker not available — restart frontend manually)." >&2
  fi
  echo "Operator sign-in:"
  echo "  email:    $email"
  echo "  password: the value you supplied"
}

load_env() {
  if [[ ! -f .env ]]; then
    echo "Missing .env — run: bash deploy/cpanel/bootstrap-server.sh init YOUR_EMAIL YOUR_PASSWORD" >&2
    exit 1
  fi
  local histexpand_was_on=false
  if [[ $- == *H* ]]; then
    histexpand_was_on=true
    set +o histexpand
  fi
  set -a
  # shellcheck disable=SC1091
  # Operator values are read by Compose env_file; do not evaluate their
  # quoting or special characters in this shell.
  source <(sed '/^ALLRACK_OPERATOR_\(EMAIL\|PASSWORD\)=/d' .env)
  set +a
  if [[ "$histexpand_was_on" == true ]]; then
    set -o histexpand
  fi
  if [[ -z "${POSTGRES_PASSWORD:-}" || "${POSTGRES_PASSWORD}" == change-me* ]]; then
    echo "Set POSTGRES_PASSWORD in .env (or run init)." >&2
    exit 1
  fi
  if [[ -z "${DATABASE_URL:-}" ]]; then
    echo "Set DATABASE_URL in .env" >&2
    exit 1
  fi
}

start_postgres() {
  need_docker
  docker compose --profile postgres up -d postgres
  echo "Waiting for Postgres…"
  for _ in $(seq 1 60); do
    if docker compose ps postgres 2>/dev/null | grep -q healthy; then
      echo "Postgres is healthy."
      return 0
    fi
    sleep 2
  done
  echo "Postgres did not become healthy — check: docker compose logs postgres" >&2
  exit 1
}

run_migrate() {
  local seed="$ROOT/console-export/data/console.db"
  if [[ ! -f "$seed" ]]; then
    echo "No $seed — copy from your dev machine:" >&2
    echo "  scp console-export/data/console.db $(whoami)@$(hostname -f):~/all-rack/console-export/data/" >&2
    return 1
  fi
  load_env
  local host_url="postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@127.0.0.1:5433/${POSTGRES_DB}"
  if [[ -d .venv-migrate ]] && .venv-migrate/bin/python --version 2>&1 | grep -q '3\.6'; then
    rm -rf .venv-migrate
  fi
  if [[ ! -d .venv-migrate ]]; then
    PYBIN="$(command -v python3.12 || command -v python3.11 || command -v python3)"
    "$PYBIN" -m venv .venv-migrate
    .venv-migrate/bin/pip install -q psycopg2-binary
  fi
  if command -v psql >/dev/null; then
    DATABASE_URL="$host_url" .venv-migrate/bin/python scripts/allrack-postgres.py stage
    return
  fi
  echo "Host psql not found — applying migration via postgres container…"
  local sql
  sql="$(.venv-migrate/bin/python scripts/allrack-postgres.py stage --print-sql --sqlite "$seed")"
  .venv-migrate/bin/python scripts/allrack-postgres.py stage --check --sqlite "$seed"
  printf '%s' "$sql" | docker compose exec -T postgres \
    psql -X -w -v ON_ERROR_STOP=1 --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f -
  echo "Migration committed via Docker psql."
}

stack_up() {
  load_env
  need_docker
  docker compose --profile postgres up -d --build
  if command -v curl >/dev/null; then
  sleep 3
    curl -sS -o /dev/null -w "Caddy entrypoint HTTP %{http_code}\n" http://127.0.0.1:18082/ || true
  fi
  docker compose ps
}

CMD="${1:-}"
shift || true

case "$CMD" in
  init)
    EMAIL="${1:-}"
    [[ -n "$EMAIL" && -n "${2:-}" ]] || { usage; exit 2; }
    write_env "$EMAIL" "$2"
    ;;
  set-operator)
    set_operator "${1:-}" "${2:-}"
    ;;
  migrate)
    start_postgres
    run_migrate
    ;;
  up)
    stack_up
    ;;
  all)
    EMAIL="${1:-}"
    [[ -n "$EMAIL" ]] || { usage; exit 2; }
    if [[ -f .env ]]; then
      echo "Existing .env preserved; operator credentials unchanged."
    else
      [[ -n "${2:-}" ]] || { usage; exit 2; }
      write_env "$EMAIL" "$2"
    fi
    start_postgres
    if [[ -f console-export/data/console.db ]]; then
      run_migrate || true
    else
      echo "Note: no console-export/data/console.db — empty Postgres until you migrate."
    fi
    stack_up
    ;;
  -h|--help|help|"")
    usage
    exit 0
    ;;
  *)
    echo "Unknown command: $CMD" >&2
    usage
    exit 2
    ;;
esac