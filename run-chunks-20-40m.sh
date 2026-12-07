#!/bin/bash
# Chunked sequential runner for ALL Rack segments 20-40m (two-row slots).
# 3-min chunks (~171 samples, ~1h each) fit inside the ~2h VM-restart gap.
# Idempotent: skips a chunk whose events.json already says "partial": false.
# Safe to re-run after a VM restart: an incomplete chunk restarts from its start.
cd /home/hatch/workspace/all-rack || exit 1
LOG=/home/hatch/workspace/all-rack/outputs/chunks-20-40m-sequence.log

is_done() {
  # Complete files carry NO "partial": true (partial files do) and a sane
  # sampled_frames count (>=150; a 3-min chunk yields ~171, 4-min ~228).
  # (Do NOT test for "partial": false — complete files omit the key entirely.)
  local f="$1/events.json" n
  [ -f "$f" ] && ! grep -q '"partial": true' "$f" \
    && n=$(grep -o '"sampled_frames": [0-9]*' "$f" | grep -o '[0-9]*') \
    && [ -n "$n" ] && [ "$n" -ge 150 ]
}

run_chunk() {
  # $1 = start-min, $2 = end-min, $3 = out-dir
  echo "$(date -u) starting $3 (start-min $1 end-min $2)" >> "$LOG"
  .venv/bin/python scripts/analyze_slots.py test-clips/cam04-20261124-0902-1022.mkv \
    --slots slots-cam04-20261124-tworow.json --start-min "$1" --end-min "$2" \
    --process-every 30 --hold-seconds 10 --grace-seconds 300 \
    --out-dir "$3" > "$3-run.log" 2>&1
  echo "$(date -u) $3 exited code $? ; per_frame lines: $(wc -l < "$3/per_frame.csv" 2>/dev/null)" >> "$LOG"
  echo "--- $3 events.json ---" >> "$LOG"
  cat "$3/events.json" >> "$LOG" 2>&1
}

echo "$(date -u) chunk runner (re)started pid $$" >> "$LOG"

run_chunk_if_needed() {
  if is_done "$3"; then
    echo "$(date -u) $3 already complete, skipping" >> "$LOG"
  else
    run_chunk "$1" "$2" "$3"
  fi
}

run_chunk_if_needed 20 23 outputs/cam04-20261124-tworow-20-23m
run_chunk_if_needed 23 26 outputs/cam04-20261124-tworow-23-26m
run_chunk_if_needed 26 30 outputs/cam04-20261124-tworow-26-30m
run_chunk_if_needed 30 33 outputs/cam04-20261124-tworow-30-33m
run_chunk_if_needed 33 36 outputs/cam04-20261124-tworow-33-36m
run_chunk_if_needed 36 40 outputs/cam04-20261124-tworow-36-40m

echo "$(date -u) ALL CHUNKS DONE" >> "$LOG"
