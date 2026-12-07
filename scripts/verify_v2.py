"""Verify the v2 (person-LOCK + segment-start take) run on 27.25-35 min.

Checks (from the task):
  (a) pink/light-top bench woman has a box for most of 28:00-30:00
      (exact fraction of frames)
  (b) red-top woman's box persists when she reclines (frames with/without)
  (c) person count at t=28:09 is 5-6 (not 3)
  (d) red-top woman's take IS now detected (TAKE + -1 MISSING)
  (e) the two existing takes (46.0 at 27:32, 28.0 at 27:39) still detected
  (f) phone-man still has 0 carrying frames and NO take

Identification (by raw-id ancestry in stable_id_map):
  - phone-man: stable id whose raw_ids contain 1.0
  - light-top (pink) woman: stable id whose raw_ids contain 28.0
  - black-top girl: stable id whose raw_ids contain 46.0
  - red-top woman: stable id whose raw_ids contain 45.0
  (If a stable id absorbed several of these, that is itself a finding
  and is reported — it would mean the stitcher merged two people.)

Usage: .venv/bin/python scripts/verify_v2.py <out-dir> [fixed4-out-dir]
"""
import csv
import json
import sys
from collections import defaultdict
from pathlib import Path

OUT = Path(sys.argv[1])
FIXED4 = Path(sys.argv[2]) if len(sys.argv) > 2 else None

ev = json.loads((OUT / "events.json").read_text())
smap = ev.get("stable_id_map", {})
# raw id -> stable id(s)
raw2stable = defaultdict(list)
for sid, info in smap.items():
    for r in info.get("raw_ids", []):
        raw2stable[r].append(sid)

def find_stable(raw):
    sids = raw2stable.get(raw, [])
    return sids[0] if sids else None

PHONE = find_stable(1.0)
LIGHT = find_stable(28.0)
BLACK = find_stable(46.0)
RED = find_stable(45.0)
print(f"stable ids: phone-man={PHONE} (raw 1.0), light-top={LIGHT} (raw 28.0), "
      f"black-top={BLACK} (raw 46.0), red-top={RED} (raw 45.0)")
for name, raw in [("phone", 1.0), ("light", 28.0), ("black", 46.0), ("red", 45.0)]:
    sids = raw2stable.get(raw, [])
    if len(sids) > 1:
        print(f"  WARNING: raw {raw} absorbed by MULTIPLE stable ids: {sids}")
# check for merged identities: one stable id absorbing two key raw ids
for sid, info in smap.items():
    keys = [r for r in info.get("raw_ids", []) if r in (1.0, 28.0, 46.0, 45.0)]
    if len(keys) > 1:
        print(f"  WARNING: stable {sid} absorbed MULTIPLE key raw ids: {keys} "
              f"(stitcher merged two people)")

# per-frame presence from stable_tracks.csv
presence = defaultdict(dict)   # t -> stable_id -> kind
with open(OUT / "stable_tracks.csv") as f:
    for row in csv.DictReader(f):
        presence[float(row["t"])][row["stable_id"]] = row["kind"]
# per-frame counts from per_frame.csv
pf = {}
with open(OUT / "per_frame.csv") as f:
    for row in csv.DictReader(f):
        pf[float(row["t"])] = row

def frac(sid, t0, t1):
    """Fraction of sampled frames in [t0,t1] where stable id `sid` has a box."""
    if sid is None:
        return None, 0, 0
    ts = sorted(t for t in presence if t0 <= t <= t1)
    n = sum(1 for t in ts if sid in presence[t])
    return (n / len(ts) if ts else None), n, len(ts)

print("\n--- (a) light-top (pink) bench woman box fraction, 28:00-30:00 ---")
f, n, tot = frac(LIGHT, 1680.0, 1800.0)
print(f"  stable {LIGHT}: {n}/{tot} frames = {f*100:.1f}%" if f is not None
      else "  light-top stable id NOT FOUND")
print("--- (b) red-top woman box persistence ---")
f, n, tot = frac(RED, 1680.0, 1800.0)
print(f"  28:00-30:00 stable {RED}: {n}/{tot} = {f*100:.1f}%" if f is not None
      else "  red-top stable id NOT FOUND")
f2, n2, tot2 = frac(RED, 1635.0, 2100.0)
print(f"  whole segment stable {RED}: {n2}/{tot2} = {f2*100:.1f}%" if f2 is not None
      else "")
# frames where red-top has NO box in 28:00-30:00
if RED is not None:
    missing = [t for t in sorted(presence) if 1680.0 <= t <= 1800.0
               and RED not in presence[t]]
    print(f"  frames WITHOUT red-top box in 28:00-30:00: {len(missing)} "
          f"(first few: {[round(x,1) for x in missing[:10]]})")

print("\n--- (c) person count at t=28:09 (t=1689.6) ---")
t28 = min(pf, key=lambda x: abs(x - 1689.6))
print(f"  closest sampled t={t28}: persons={pf[t28]['persons']} "
      f"(fixed4: 3; target 5-6)")
print(f"  stable ids present: {sorted(presence[t28].items())}")

print("\n--- (d)+(e) takes ---")
for e in ev["events"]:
    print(f"  {e['type']} t={e['t']} track={e['track_id']} slot={e.get('slot')} "
          f"take_id={e.get('take_id')} "
          f"{'SEG-START-INFERRED' if e.get('segment_start_inferred') else ''}")
print(f"  scores: {ev.get('scores')}")
print(f"  applied: {ev.get('applied_scoring_events')}")
# check each expected take
takes = {e.get("track_id"): e for e in ev["events"] if e["type"] == "TAKE"}
for name, sid in [("red-top", RED), ("light-top", LIGHT), ("black-top", BLACK)]:
    if sid is not None and sid in takes:
        e = takes[sid]
        print(f"  (d/e) {name} stable {sid}: TAKE t={e['t']} take_id={e['take_id']} "
              f"slot={e.get('slot')} inferred={e.get('segment_start_inferred', False)}")
    else:
        print(f"  (d/e) {name} stable {sid}: NO TAKE  <-- MISSING" if sid else
              f"  (d/e) {name}: stable id not found, cannot check")

print("\n--- (f) phone-man carrying / take ---")
if PHONE is not None:
    carry_frames = sum(1 for t, r in pf.items()
                       if PHONE in (r["carrying"].split(";")
                                    if r["carrying"] != "-" else []))
    print(f"  phone-man stable {PHONE}: carrying frames = {carry_frames} (target 0)")
    print(f"  phone-man take: {'YES take_id=' + str(takes[PHONE]['take_id']) if PHONE in takes else 'NO (correct)'}")
else:
    print("  phone-man stable id NOT FOUND")

print("\n--- ID sequences (stable id -> raw ids absorbed) ---")
for name, sid in [("phone-man", PHONE), ("light-top", LIGHT),
                  ("black-top", BLACK), ("red-top", RED)]:
    if sid is not None:
        info = smap.get(sid, {})
        print(f"  {name}: stable {sid}, raw ids absorbed: {info.get('raw_ids')}, "
              f"first_t={info.get('first_t')}, last_t={info.get('last_t')}")
    else:
        print(f"  {name}: stable id NOT FOUND")
print(f"\n  total stable identities created: {len(smap)}")
print(f"  total raw ids absorbed: {sum(len(i.get('raw_ids', [])) for i in smap.values())}")

print("\n--- occupancy ---")
print(f"  slot occupancy: {ev.get('slot_occupancy')}")
print(f"  inconclusive entries: {len(ev.get('inconclusive', []))}")
for i in ev.get("inconclusive", []):
    print(f"    {i}")

if FIXED4 is not None:
    fev = json.loads((FIXED4 / "events.json").read_text())
    print("\n--- fixed4 comparison ---")
    print(f"  fixed4 events: {[(e['type'], e['t'], e['track_id']) for e in fev['events']]}")
    print(f"  fixed4 scores: {fev.get('scores')}")
    print(f"  v2     events: {[(e['type'], e['t'], e['track_id']) for e in ev['events']]}")
    print(f"  v2     scores: {ev.get('scores')}")
