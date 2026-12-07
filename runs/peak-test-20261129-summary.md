# ALL Rack peak-hours test — 19:30–20:00, 3 Nov 2026 (CAM 04)

Run overnight 29–30 Nov 2026. New carrying-confirmation logic + mirror fix
(person conf 0.4, left-wall mirror polygon). Segment split across two files
of the same continuous 3 Nov block.

## Result: ZERO confirmed events in the full 30-min peak window

| Run | Window | Footage | Confirmed | Unconfirmed | Persons mean / max |
|-----|--------|---------|-----------|-------------|--------------------|
| RUN 1 | 19:30–19:42 (file 20, 68–80 min) | 12 min | 0 | 0 | 4.15 / 8 |
| RUN 2 | 19:42–20:00 (file 20b, 0–17 min) | 17 min | 0 | 4 | 3.0 / 8 |

No events scored. No pending takes. Scores: {}.

## RUN 2 unconfirmed (all rack-count noise, no carrying change in window)
- t=10.5 RETURN_UNCONFIRMED (31→32) — segment-boundary artifact: level
  initialised at 31 from the first flickery samples, then settled to 32.
  Nobody was carrying at t=0; the brief carrying flickers never formed a
  3 s debounced streak.
- t=497.9 TAKE_UNCONFIRMED (32→31), t=512.6 RETURN_UNCONFIRMED (31→32),
  t=584.8 TAKE_UNCONFIRMED (32→31) — sustained level changes (10–15 s)
  with no debounced carrying start/stop in the ±5 s window. Carrying
  signal near them is 1–5 sample bursts only (track 596: max 4 samples;
  track 654: exactly 5 samples, 583.1–584.8, then drops — debounce needs 7).

## Run integrity
- TWO VM restarts during the night (18:56 UTC, 20:58 UTC). Both runs
  recovered from incremental per_frame.csv + resume from just before the
  kill point (RUN 1 resumed 72.5 min, RUN 2 resumed 11.5 min).
- RUN 2's killed portion (0–12.2 min) had no events.json, so its events
  were reconstructed from per_frame.csv with /tmp/reconstruct_events.py,
  which mirrors analyze_segment.py's logic exactly. VALIDATED: the same
  script reproduces runs/rerun-20261129-carrying/events.json exactly
  (0 events, 1 TAKE_UNCONFIRMED at t=1533.8, scores match).
- RUN 1 merged: 1716 rows, t=4080.0–4799.6. RUN 2 merged: 2431 rows,
  t=0.0–1020.0. Full 30-min coverage, no gaps.

## Signal quality notes
- Raw rack count swings 28–32 at peak (RUN 1 resume min 30, RUN 2 resume
  min 28) vs 31–32 in the quiet 20–26 min window. The total-count signal
  is much noisier at peak — more people occluding the rack.
- Carrying activity: RUN 1 53% of rows, RUN 2 15% of rows — yet neither
  produced a confirmed event. The carrying signal is flickery 1–5 sample
  bursts; the 3 s debounce filters nearly all of it.
- Mirror fix holding: max 8 persons/frame in a BUSY peak window vs max 11
  before the fix in a quiet window.

## Files
- runs/peak-1930-1942-20261129/ (partial, killed) + per_frame_merged.csv
- runs/peak-1930-1942-20261129-resume1/ (72.5–80 min, events.json)
- runs/peak-1942-2000-20261129/ (partial, killed) + per_frame_merged.csv
- runs/peak-1942-2000-20261129/events_reconstructed_partial.json
- runs/peak-1942-2000-20261129-resume1/ (11.5–17 min, events.json)

## Interpretation
The logic works as designed (rejects noise), but the peak slice produced
no scorable events. Next step is NOT more of the same footage: either
(a) frame-review 19:30–20:00 to check whether real takes/returns actually
occurred in view, or (b) per-slot occupancy — a specific slot changing
state is a far cleaner signal than the flickering total count.
