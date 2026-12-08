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

for required in \
  weights/cam04cctv-v1.onnx \
  weights/yolov8n.onnx \
  models/yolo26n-reid.onnx \
  yolov8n.pt \
  model-manifest.json
do
  if [[ ! -f "$required" ]]; then
    echo "Missing required artifact: $required" >&2
    exit 1
  fi
done

echo "Creating $OUT"

tar -czf "$OUT" \
  --exclude='./.git' \
  --exclude='./outputs' \
  --exclude='./.venv' \
  --exclude='./.venv-native' \
  --exclude='./wheel-cache' \
  --exclude='./node_modules' \
  --exclude='./console-build/node_modules' \
  --exclude='./console-build/.bun-cache' \
  --exclude='./test-clips/*.mkv' \
  --exclude='./test-clips/*.mp4' \
  --exclude='./test-clips/*.webm' \
  --exclude='./weights/clip' \
  --exclude='./console-export/data/console.db' \
  --exclude='./console-export/data/console.db-*' \
  --exclude='./**/.env' \
  --exclude='./**/.env.*' \
  \
  ./AGENTS.md \
  ./README.md \
  ./model-manifest.json \
  ./docker-compose.yml \
  ./Caddyfile \
  ./yolov8n.pt \
  ./deploy/cpanel \
  ./backend \
  ./console-build \
  ./console-export/dist \
  ./console-export/data/clips \
  ./console-export/data/member-photos \
  ./console-export/local-api.js \
  ./console-export/native-ort-bridge.js \
  ./console-export/README.md \
  ./identity/retained_botsort.py \
  ./models/yolo26n-reid.onnx \
  ./scripts/allrack-postgres.py \
  ./scripts/run_allrack.py \
  ./scripts/run_evaluation_job.py \
  ./weights/cam04cctv-v1.onnx \
  ./weights/yolov8n.onnx

ls -lh "$OUT"
echo "Upload this archive to the server, extract under ~/all-rack (or similar), then follow deploy/cpanel/README.md"