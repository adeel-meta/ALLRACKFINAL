#!/bin/bash
# Migrate ALL Rack workspace (VM) -> user PC Desktop (~/Desktop/rack/all-rack)
# Uses rsync over Tailscale SSH. Resumable; safe to re-run.
set -u
SRC="$HOME/workspace/all-rack/"
DST="waisf@100.111.42.95:~/Desktop/rack/all-rack/"
SSH_WRAPPER="$HOME/workspace/all-rack/ssh-tailscale.sh"

echo "=== ALL Rack migration: VM -> PC Desktop ==="
echo "SRC: $SRC"
echo "DST: $DST"
echo "Excludes: */frames/ (regenerable renders), __pycache__/, .venv/, the 2.1GB Nov-24 source video"
echo "Started: $(date)"
echo

rsync -avz --progress --partial --inplace \
  -e "$SSH_WRAPPER" \
  "$SRC" "$DST" \
  --exclude='*/frames/' \
  --exclude='__pycache__/' \
  --exclude='.venv/' \
  --exclude='cam04-20261124-0902-1022.mkv' \
  --exclude='.git/'

RC=$?
echo
echo "Finished: $(date) — rsync exit code: $RC"
if [ $RC -eq 0 ]; then
  echo "MIGRATION OK"
else
  echo "MIGRATION exit code $RC (re-run this script to resume)"
fi
