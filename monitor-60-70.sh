#!/bin/bash
# Monitor adopted pid 2009 (60-70 full segment). Logs progress every 5 min.
# Exits when pid dies OR events.json shows partial:false.
LOG=monitor-60-70.log
OUT=outputs/cam04-20261124-tworow-60-70m
echo "$(date -u +%H:%M:%S) monitor started, pid 2009" >> $LOG
while kill -0 2009 2>/dev/null; do
  if [ -f $OUT/events.json ] && grep -q '"partial": false' $OUT/events.json 2>/dev/null; then
    echo "$(date -u +%H:%M:%S) COMPLETED partial=false" >> $LOG
    break
  fi
  LASTT=$(tail -1 $OUT/per_frame.csv 2>/dev/null | cut -d, -f1)
  N=$(wc -l < $OUT/per_frame.csv 2>/dev/null)
  echo "$(date -u +%H:%M:%S) alive last_t=$LASTT samples=$N" >> $LOG
  sleep 300
done
if ! kill -0 2009 2>/dev/null; then
  echo "$(date -u +%H:%M:%S) PID 2009 DEAD" >> $LOG
fi
LASTT=$(tail -1 $OUT/per_frame.csv 2>/dev/null | cut -d, -f1)
N=$(wc -l < $OUT/per_frame.csv 2>/dev/null)
echo "$(date -u +%H:%M:%S) FINAL last_t=$LASTT samples=$N" >> $LOG
cat $OUT/events.json 2>/dev/null >> $LOG
echo "MONITOR DONE" >> $LOG
