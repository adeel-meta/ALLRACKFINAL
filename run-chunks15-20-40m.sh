#!/bin/bash
# 1.5-min chunk runner for ALL Rack segments 20-40m (two-row slots).
# Chunks of AT MOST 1.5 min (~85 samples, ~30 min) fit inside the ~40-min
# VM-reboot cadence. 20-23 and 23-26 are already complete (3-min chunks,
# kept as-is); this runner skips them and runs 1.5-min chunks from 26:00.
# Idempotent: skips a chunk whose events.json is complete (no "partial": true
# and sampled_frames >= 25). Safe to re-run after a VM restart.
cd /home/hatch/workspace/all-rack || exit 1
LOG=/home/hatch/workspace/all-rack/outputs/chunks15-20-40m-sequence.log

is_done() {
  # Complete files carry NO "partial": true (partial files do) and a sane
  # sampled_frames count (>=25; a 0.5-min chunk yields ~28, 1.5-min ~85).
  # (Do NOT test for "partial": false — complete files omit the key entirely.)
  local f="$1/events.json" n
  [ -f "$f" ] && ! grep -q '"partial": true' "$f" \
    && n=$(grep -o '"sampled_frames": [0-9]*' "$f" | grep -o '[0-9]*') \
    && [ -n "$n" ] && [ "$n" -ge 25 ]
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

run_chunk_if_needed() {
  if is_done "$3"; then
    echo "$(date -u) $3 already complete, skipping" >> "$LOG"
  else
    run_chunk "$1" "$2" "$3"
  fi
}

echo "$(date -u) 1.5-min chunk runner (re)started pid $$" >> "$LOG"

# Already-complete 3-min chunks (kept as-is; skipped if present).
run_chunk_if_needed 20 23 outputs/cam04-20261124-tworow-20-23m
run_chunk_if_needed 23 26 outputs/cam04-20261124-tworow-23-26m
# 1.5-min chunks from 26:00 to 40:00.
run_chunk_if_needed 26 27.5 outputs/cam04-20261124-tworow-26-27p5m
run_chunk_if_needed 27.5 29 outputs/cam04-20261124-tworow-27p5-29m
run_chunk_if_needed 29 30.5 outputs/cam04-20261124-tworow-29-30p5m
run_chunk_if_needed 30.5 32 outputs/cam04-20261124-tworow-30p5-32m
run_chunk_if_needed 32 33.5 outputs/cam04-20261124-tworow-32-33p5m
run_chunk_if_needed 33.5 35 outputs/cam04-20261124-tworow-33p5-35m
run_chunk_if_needed 35 36.5 outputs/cam04-20261124-tworow-35-36p5m
run_chunk_if_needed 36.5 38 outputs/cam04-20261124-tworow-36p5-38m
run_chunk_if_needed 38 39.5 outputs/cam04-20261124-tworow-38-39p5m
run_chunk_if_needed 39.5 40 outputs/cam04-20261124-tworow-39p5-40m

echo "$(date -u) ALL CHUNKS DONE" >> "$LOG"
