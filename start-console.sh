#!/usr/bin/env bash
set -euo pipefail
export CONSOLE_PORT="${CONSOLE_PORT:-8000}"
ROOT="$(cd "$(dirname "$0")" && pwd -P)"

# Bun only auto-loads .env in console-build; operator login also lives in the checkout .env.
load_operator_env() {
  local file="$1"
  [[ -f "$file" ]] || return 0
  while IFS= read -r line || [[ -n "$line" ]]; do
    case "$line" in
      ALLRACK_OPERATOR_EMAIL=*|ALLRACK_OPERATOR_PASSWORD=*)
        local key=${line%%=*} val=${line#*=}
        val=${val#\"}; val=${val%\"}
        val=${val#\'}; val=${val%\'}
        export "$key=$val"
        ;;
    esac
  done < "$file"
}
load_operator_env "$ROOT/.env"
load_operator_env "$ROOT/console-build/.env"
if [[ $# -gt 1 || ( $# -eq 1 && "${1:-}" != "--restart" ) ]]; then
  echo "Usage: bash start-console.sh [--restart]" >&2
  exit 2
fi
if [[ ! "$CONSOLE_PORT" =~ ^[0-9]{1,5}$ ]] || (( 10#$CONSOLE_PORT < 1 || 10#$CONSOLE_PORT > 65535 )); then
  echo "CONSOLE_PORT must be a port between 1 and 65535." >&2
  exit 2
fi

console_listeners() {
  lsof -nP -t -iTCP:"$CONSOLE_PORT" -sTCP:LISTEN 2>/dev/null | sort -u || true
}

is_this_console() {
  local pid="$1" executable cwd arg resolved
  [[ "$pid" =~ ^[0-9]+$ && -O "/proc/$pid" ]] || return 1
  executable="$(readlink -f "/proc/$pid/exe")" || return 1
  cwd="$(readlink -f "/proc/$pid/cwd")" || return 1
  case "${executable##*/}" in bun|bun-*) ;; *) return 1 ;; esac
  while IFS= read -r -d '' arg; do
    case "${arg##*/}" in
      server-local.ts|server.js)
        [[ "$arg" = /* ]] || arg="$cwd/$arg"
        resolved="$(realpath -m "$arg")" || continue
        if [[ "$resolved" == "$ROOT/console-build/server-local.ts" || "$resolved" == "$ROOT/console-export/server.js" ]]; then
          return 0
        fi
        ;;
    esac
  done < "/proc/$pid/cmdline"
  return 1
}

checkout_launcher_parent() {
  local console="$1" parent arg cwd resolved exe
  parent="$(ps -o ppid= -p "$console" | tr -d '[:space:]')" || return 1
  [[ "$parent" =~ ^[0-9]+$ && "$parent" -gt 1 && -O "/proc/$parent" ]] || return 1
  exe="$(readlink -f "/proc/$parent/exe")" || return 1
  [[ "${exe##*/}" == bash ]] || return 1
  cwd="$(readlink -f "/proc/$parent/cwd")" || return 1
  while IFS= read -r -d '' arg; do
    [[ "${arg##*/}" == "start-console.sh" ]] || continue
    if [[ "$cwd" == "$ROOT/console-build" && ( "$arg" == "start-console.sh" || "$arg" == "./start-console.sh" ) ]]; then
      arg="$ROOT/start-console.sh"
    elif [[ "$arg" != /* ]]; then
      arg="$cwd/$arg"
    fi
    resolved="$(realpath -m "$arg")" || continue
    if [[ "$resolved" == "$ROOT/start-console.sh" ]]; then
      printf '%s\n' "$parent"
      return 0
    fi
  done < "/proc/$parent/cmdline"
  return 1
}

checkout_native_child() {
  local launcher="$1" pid arg app_dir native_app
  [[ -n "$launcher" ]] || return 1
  while read -r pid; do
    [[ "$pid" =~ ^[0-9]+$ && -r "/proc/$pid/cmdline" ]] || continue
    app_dir=false
    native_app=false
    while IFS= read -r -d '' arg; do
      [[ "$arg" != "$ROOT/backend" ]] || app_dir=true
      [[ "$arg" != "native_app:app" ]] || native_app=true
    done < "/proc/$pid/cmdline"
    if [[ "$app_dir" == true && "$native_app" == true ]]; then
      printf '%s\n' "$pid"
      return 0
    fi
  done < <(ps -o pid= --ppid "$launcher")
  return 1
}

process_running() {
  local state=""
  [[ -n "$1" ]] || return 1
  state="$(ps -o stat= -p "$1")" || return 1
  [[ "$state" != Z* ]]
}

if [[ "${1:-}" == "--restart" ]]; then
  if ! command -v lsof >/dev/null || [[ ! -d /proc/self ]]; then
    echo "Safe restart needs lsof and /proc. Stop the old console in its terminal first." >&2
    exit 1
  fi
  mapfile -t listeners < <(console_listeners)
  if (( ${#listeners[@]} )); then
    if (( ${#listeners[@]} != 1 )) || ! is_this_console "${listeners[0]}"; then
      echo "Port $CONSOLE_PORT is held by a process outside this checkout: ${listeners[*]}." >&2
      echo "Inspect it with lsof -nP -iTCP:$CONSOLE_PORT -sTCP:LISTEN." >&2
      exit 1
    fi
    previous_launcher="$(checkout_launcher_parent "${listeners[0]}")" || previous_launcher=""
    previous_native="$(checkout_native_child "$previous_launcher")" || previous_native=""
    echo "Stopping All Rack PID ${listeners[0]} on port $CONSOLE_PORT."
    kill -TERM "${listeners[0]}"
    for attempt in {1..50}; do
      if [[ -z "$(console_listeners)" ]] && ! process_running "$previous_launcher" && ! process_running "$previous_native"; then
        break
      fi
      sleep 0.2
    done
    if [[ -n "$(console_listeners)" ]]; then
      echo "Port $CONSOLE_PORT did not become free. Stop the old console in its terminal and retry." >&2
      exit 1
    fi
    if process_running "$previous_launcher" || process_running "$previous_native"; then
      echo "The previous All Rack launcher is still shutting down its backend. Retry after it exits." >&2
      exit 1
    fi
  fi
fi
native_pid=""
console_pid=""
cleanup() {
  [[ -z "$console_pid" ]] || kill "$console_pid" 2>/dev/null || true
  if [[ -n "$native_pid" ]]; then
    kill "$native_pid" 2>/dev/null || true
    wait "$native_pid" 2>/dev/null || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# A configured backend (including Docker) owns its own inference service.
# Otherwise start the local Python video analysis service.
if [[ ! "${BACKEND_INTERNAL_URL:-}" =~ [^[:space:]] ]]; then
  export BACKEND_INTERNAL_URL="http://127.0.0.1:8001"
  native_python=""
  for candidate in "$ROOT/.venv-native/bin/python" "$ROOT/.venv/bin/python" python3; do
    if "$candidate" -c 'import fastapi, uvicorn, numpy, onnxruntime, cv2, lap, ultralytics' 2>/dev/null; then
      native_python="$candidate"
      break
    fi
  done
  if [[ -n "$native_python" ]]; then
    native_healthy() {
      "$native_python" -c '
import json
from urllib.request import ProxyHandler, build_opener
with build_opener(ProxyHandler({})).open("http://127.0.0.1:8001/api/video-analysis/health", timeout=1) as response:
    raise SystemExit(0 if json.load(response).get("ok") is True else 1)
' 2>/dev/null
    }
    # Older launchers could exit before their backend released its listener.
    if native_healthy && sleep 0.4 && native_healthy; then
      echo "Using existing local inference service on port 8001."
    else
      PYTHONPATH="$ROOT${PYTHONPATH:+:$PYTHONPATH}" YOLO_CONFIG_DIR="$ROOT/outputs/.ultralytics" \
        "$native_python" -m uvicorn native_app:app --app-dir "$ROOT/backend" --host 127.0.0.1 --port 8001 --timeout-graceful-shutdown 4 &
      native_pid=$!
      native_ready=false
      for attempt in {1..50}; do
        if native_healthy; then
          native_ready=true
          break
        fi
        kill -0 "$native_pid" 2>/dev/null || break
        sleep 0.1
      done
      if [[ "$native_ready" == true ]]; then
        echo "Python video analysis ready on port 8001."
      else
        echo "Python video analysis unavailable. See the backend startup output above."
      fi
    fi
  else
    echo "Python video analysis dependencies are missing. Install into the local environment:"
    echo "  cd '$ROOT' && python3 -m venv .venv-native && .venv-native/bin/pip install -r backend/requirements-native.txt"
  fi
fi
cd "$ROOT/console-build"
bun server-local.ts &
console_pid=$!
if command -v curl >/dev/null; then
  for attempt in {1..30}; do
    kill -0 "$console_pid" 2>/dev/null || break
    session="$(curl --noproxy '*' --silent --fail --max-time 1 "http://127.0.0.1:$CONSOLE_PORT/operator/session" 2>/dev/null || true)"
    if [[ "$session" == '{"authenticated":false}' ]]; then
      echo "Sign-in endpoint ready at http://localhost:$CONSOLE_PORT."
      break
    fi
    sleep 0.2
  done
fi
wait "$console_pid"
