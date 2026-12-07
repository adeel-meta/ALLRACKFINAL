#!/usr/bin/env bash
set -euo pipefail
export CONSOLE_PORT="${CONSOLE_PORT:-8000}"
ROOT="$(cd "$(dirname "$0")" && pwd)"
native_pid=""
console_pid=""
cleanup() {
  [[ -z "$console_pid" ]] || kill "$console_pid" 2>/dev/null || true
  [[ -z "$native_pid" ]] || kill "$native_pid" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# A configured backend (including Docker) owns its own inference service.
# Otherwise use a lightweight native runtime when installed on this machine.
if [[ -z "${BACKEND_INTERNAL_URL:-}" ]]; then
  native_python=""
  for candidate in "$ROOT/.venv-native/bin/python" "$ROOT/.venv/bin/python" python3; do
    if "$candidate" -c 'import fastapi, uvicorn, numpy, onnxruntime' 2>/dev/null; then
      native_python="$candidate"
      break
    fi
  done
  if [[ -n "$native_python" ]]; then
    if "$native_python" -c 'import urllib.request; urllib.request.urlopen("http://127.0.0.1:8001/api/native-infer/health", timeout=1)' 2>/dev/null; then
      echo "Using existing local inference service on port 8001."
    else
      "$native_python" -m uvicorn native_app:app --app-dir "$ROOT/backend" --host 127.0.0.1 --port 8001 &
      native_pid=$!
      native_ready=false
      for attempt in {1..50}; do
        if "$native_python" -c 'import urllib.request; urllib.request.urlopen("http://127.0.0.1:8001/api/native-infer/health", timeout=0.2)' 2>/dev/null; then
          native_ready=true
          break
        fi
        kill -0 "$native_pid" 2>/dev/null || break
        sleep 0.1
      done
      if [[ "$native_ready" == true ]]; then
        echo "Native CPU inference ready on port 8001."
      else
        echo "Native inference unavailable; the console will use browser inference."
      fi
    fi
  else
    echo "Using browser inference. For native CPU acceleration, install once:"
    echo "  cd '$ROOT' && python3 -m venv .venv-native && .venv-native/bin/pip install -r backend/requirements-native.txt"
  fi
fi
cd "$ROOT/console-build"
bun server-local.ts &
console_pid=$!
wait "$console_pid"
