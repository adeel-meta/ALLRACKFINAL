#!/usr/bin/env bash
# Build a tarball small enough to upload via cPanel File Manager or scp.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="${1:-$ROOT/../all-rack-cpanel-$STAMP.tar.gz}"

cd "$ROOT"

if [[ ! -f console-export/dist/index.html ]]; then
  echo "Missing console-export/dist — run: bash console-build/deploy-client.sh" >&2
  exit 1
fi

model_paths=$(python3 - <<'PY'
import hashlib
import json
from pathlib import Path

manifest = json.loads(Path('model-manifest.json').read_text())
for name in ('rack', 'person', 'personRecovery', 'reid', 'faceDetector', 'faceRecognizer'):
    if name not in manifest:
        raise SystemExit(f'Missing model in manifest: {name}')
for model in manifest.values():
    path = Path(model['file'])
    if (len(path.parts) != 2 or path.parts[0] not in ('weights', 'models') or
            path.suffix != '.onnx' or path.is_symlink() or not path.is_file()):
        raise SystemExit(f'Missing or invalid model file: {path}')
    with path.open('rb') as source:
        checksum = hashlib.file_digest(source, 'sha256').hexdigest()
    if path.stat().st_size != model['bytes'] or checksum != model['sha256']:
        raise SystemExit(f'Model differs from the manifest: {path}')
    print(f'./{path}')
PY
)
mapfile -t models <<< "$model_paths"

# Match the Dockerfiles and Compose bind mounts. Keep existing console media
# exports available and exclude the developer tree and local database files.
files=(
  ./.dockerignore ./AGENTS.md ./README.md ./model-manifest.json ./docker-compose.yml ./Caddyfile ./yolov8n.pt ./yolov8n-pose.pt
  ./deploy/cpanel ./docs/workspace-storage.md
  ./backend/Dockerfile ./backend/requirements.txt ./backend/app.py ./backend/native_infer.py
  ./backend/video_pipeline_api.py ./backend/streaming_source.py ./backend/member_capture_api.py ./backend/pipeline ./backend/static
  ./backend/settings.json ./backend/members.json
  ./console-build/package.json ./console-build/bun.lock ./console-build/local-packages
  ./console-build/client/build-local.mjs ./console-build/client/index.html ./console-build/client/src
  ./console-build/server-local.ts ./console-build/server/src
  ./console-export/Dockerfile ./console-export/Dockerfile.dockerignore ./console-export/dist
  ./console-export/data/clips ./console-export/data/member-photos
  ./console-export/local-api.js ./console-export/native-ort-bridge.js ./console-export/README.md
  ./identity/retained_botsort.py ./scripts/allrack-postgres.py ./scripts/run_allrack.py ./scripts/run_evaluation_job.py
  "${models[@]}"
)

if [[ ! -f backend/pipeline/calibrations/cam04.json ]]; then
  echo "Missing CAM 04 camera profile." >&2
  exit 1
fi

echo "Creating $OUT"

stage=$(mktemp -- "${OUT}.tmp.XXXXXX")
trap 'rm -f -- "$stage"' EXIT
tar -czf "$stage" \
  --exclude='.git' --exclude='.env' --exclude='.env.*' --exclude='*.pem' \
  --exclude='__pycache__' --exclude='*.pyc' --exclude='node_modules' --exclude='*.upload' \
  --exclude='./console-build/client/src/assets/models' --exclude='./console-build/client/src/assets/ort' \
  -- "${files[@]}"
mv -f -- "$stage" "$OUT"

ls -lh "$OUT"
echo "Upload this archive to the server, extract under ~/all-rack (or similar), then follow deploy/cpanel/README.md"
