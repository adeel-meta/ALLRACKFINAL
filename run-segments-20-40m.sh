#!/bin/bash
# Idempotent sequential runner for ALL Rack segments 20-30m then 30-40m.
# Skips a segment whose events.json already says partial:false (complete).
# Safe to re-run after a VM restart: incomplete segments restart from their start.
cd /home/hatch/workspace/all-rack || exit 1
LOG=/home/hatch/workspace/all-rack/outputs/segments-20-40m-sequence.log

is_done() {
  # $1 = out-dir; done if events.json exists and contains "partial": false
  [ -f "$1/events.json" ] && grep -q '"partial": false' "$1/events.json"
}

run_seg() {
  # $1 = start-min, $2 = end-min, $3 = out-dir
  echo "$(date -u) starting $3 (start-min $1 end-min $2)" >> "$LOG"
  .venv/bin/python scripts/analyze_slots.py test-clips/cam04-20261124-0902-1022.mkv \
    --slots slots-cam04-20261124-tworow.json --start-min "$1" --end-min "$2" \
    --process-every 30 --hold-seconds 10 --grace-seconds 300 \
    --out-dir "$3" > "$3-run.log" 2>&1
  echo "$(date -u) $3 exited code $? ; per_frame lines: $(wc -l < "$3/per_frame.csv" 2>/dev/null)" >> "$LOG"
}

echo "$(date -u) sequence runner (re)started pid $$" >> "$LOG"

if is_done outputs/cam04-20261124-tworow-20-30m; then
  echo "$(date -u) 20-30m already complete, skipping" >> "$LOG"
else
  run_seg 20 30 outputs/cam04-20261124-tworow-20-30m
fi

if is_done outputs/cam04-20261124-tworow-30-40m; then
  echo "$(date -u) 30-40m already complete, skipping" >> "$LOG"
else
  run_seg 30 40 outputs/cam04-20261124-tworow-30-40m
fi

echo "$(date -u) SEQUENCE DONE" >> "$LOG"
echo "--- 20-30m events.json ---" >> "$LOG"
cat outputs/cam04-20261124-tworow-20-30m/events.json >> "$LOG" 2>&1
echo "--- 30-40m events.json ---" >> "$LOG"
cat outputs/cam04-20261124-tworow-30-40m/events.json >> "$LOG" 2>&1
