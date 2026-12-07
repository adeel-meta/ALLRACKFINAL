"""Verify a v3 (person-LOCK + departure gate) run on 27.25-35 min.

Checks (from the task):
  (a) pink/light-top bench woman has a box for most of 28:00-30:00
      (exact fraction of frames)
  (b) red-top woman's box persists when she reclines (frames with/without)
  (c) person count at t=28:09 is 5-6 (not 3)
  (d) red-top woman's take IS now detected (TAKE + -1 MISSING)
  (e) the two existing takes (black-top 27:32, light-top 27:39) still detected
  (f) phone-man still has 0 carrying frames and NO take

Identification — by POSITION and TIME, not by raw ids (raw ids differ
across runs because the tracker config changed):
  - phone-man: the stable id whose raw_ids contain 1.0 (the tracker
    assigns 1.0 to the first track, the phone-man, in every run) and
    whose median cx is ~800-900 (left side of the frame).
  - bench women: stable ids present in the bench rect
    (cx 1600-2050, cy 280-650) during 28:00-30:00. The light-top and
    red-top women are the two main bench occupants.
  - takes: identified by TIME. Black-top take ~1652.8 (27:32),
    light-top take ~1659-1660 (27:39), red-top take = the
    segment-start inferred take (if any).

Usage: .venv/bin/python scripts/verify_v3.py <out-dir> [fixed4-out-dir]
"""
import csv
import json
import statistics
import sys
from collections import defaultdict
from pathlib import Path

OUT = Path(sys.argv[1])
FIXED4 = Path(sys.argv[2]) if len(sys.argv) > 2 else None

ev = json.loads((OUT / "events.json").read_text())
smap = ev.get("stable_id_map", {})

# --- phone-man: stable id with raw 1.0 ---
raw2stable = defaultdict(list)
for sid, info in smap.items():
    for r in info.get("raw_ids", []):
        raw2stable[r].append(sid)
PHONE = raw2stable.get(1.0, [None])[0]

# --- per-frame presence from stable_tracks.csv ---
presence = defaultdict(dict)   # t -> stable_id -> (kind, cx, cy)
with open(OUT / "stable_tracks.csv") as f:
    for row in csv.DictReader(f):
        presence[float(row["t"])][row["stable_id"]] = (
            row["kind"], float(row["cx"]), float(row["cy"]))
# per-frame counts from per_frame.csv
pf = {}
with open(OUT / "per_frame.csv") as f:
    for row in csv.DictReader(f):
        pf[float(row["t"])] = row

BENCH_RECT = (1600, 280, 2050, 650)


def in_bench(cx, cy):
    return (BENCH_RECT[0] <= cx <= BENCH_RECT[2]
            and BENCH_RECT[1] <= cy <= BENCH_RECT[3])


def bench_sids(t0, t1):
    """Stable ids that appear in the bench rect in [t0, t1], with frame counts."""
    counts = defaultdict(int)
    for t in sorted(presence):
        if t0 <= t <= t1:
            for sid, (kind, cx, cy) in presence[t].items():
                if in_bench(cx, cy):
                    counts[sid] += 1
    return counts


print(f"phone-man stable id: {PHONE}")
print(f"total stable identities: {len(smap)}")

print("\n--- (a)+(b) bench-woman box fraction, 28:00-30:00 ---")
ts = sorted(t for t in presence if 1680.0 <= t <= 1800.0)
n_any = sum(1 for t in ts
            if any(in_bench(cx, cy)
                   for (kind, cx, cy) in presence[t].values()))
print(f"  frames with ANY bench box: {n_any}/{len(ts)} = "
      f"{100.0 * n_any / len(ts):.1f}%")
bc = bench_sids(1680.0, 1800.0)
for sid, n in sorted(bc.items(), key=lambda kv: -kv[1]):
    kinds = {presence[t][sid][0] for t in ts if sid in presence[t]}
    print(f"  stable {sid}: {n}/{len(ts)} frames = {100.0*n/len(ts):.1f}% "
          f"(kinds: {sorted(kinds)})")

print("\n--- (c) person count at t=28:09 (t=1689.6) ---")
t28 = min(pf, key=lambda x: abs(x - 1689.6))
print(f"  closest sampled t={t28}: persons={pf[t28]['persons']} "
      f"(fixed4: 3; target 5-6)")
print(f"  stable ids present: {sorted(presence[t28].items())}")
# also report the mean persons in 28:00-30:00
win = [int(r["persons"]) for t, r in pf.items() if 1680.0 <= t <= 1800.0]
print(f"  mean persons 28:00-30:00: {statistics.mean(win):.2f} "
      f"(fixed4: 4.93)")
allp = [int(r["persons"]) for r in pf.values()]
print(f"  mean persons whole segment: {statistics.mean(allp):.2f} "
      f"(fixed4: 5.30)")

print("\n--- (d)+(e) takes ---")
for e in ev["events"]:
    print(f"  {e['type']} t={e['t']} track={e['track_id']} slot={e.get('slot')} "
          f"take_id={e.get('take_id')} "
          f"{'SEG-START-INFERRED' if e.get('segment_start_inferred') else ''} "
          f"{'DEPARTURE' if e.get('departure_confirmed') else ''}")
print(f"  scores: {ev.get('scores')}")
print(f"  applied: {ev.get('applied_scoring_events')}")
takes = [e for e in ev["events"] if e["type"] == "TAKE"]
# black-top take ~1652.8, light-top take ~1659-1660
bt = [e for e in takes if abs(e["t"] - 1652.8) < 3]
lt = [e for e in takes if abs(e["t"] - 1659.5) < 3]
inferred = [e for e in takes if e.get("segment_start_inferred")]
print(f"  (e) black-top take ~27:32: {'FOUND ' + str([(e['t'], e['track_id']) for e in bt]) if bt else 'MISSING'}")
print(f"  (e) light-top take ~27:39: {'FOUND ' + str([(e['t'], e['track_id']) for e in lt]) if lt else 'MISSING'}")
print(f"  (d) red-top inferred take: {'FOUND ' + str([(e['t'], e['track_id']) for e in inferred]) if inferred else 'MISSING (no segment-start inferred take)'}")
print(f"  total takes: {len(takes)} (fixed4: 2)")

print("\n--- (f) phone-man carrying / take ---")
if PHONE is not None:
    carry_frames = sum(
        1 for t, r in pf.items()
        if PHONE in (r["carrying"].split(";")
                     if r["carrying"] != "-" else []))
    print(f"  phone-man stable {PHONE}: carrying frames = {carry_frames} (target 0)")
    pt = [e for e in takes if str(e["track_id"]) == str(PHONE)]
    print(f"  phone-man take: {'YES ' + str(pt) + ' <-- WRONG' if pt else 'NO (correct)'}")
else:
    print("  phone-man stable id NOT FOUND")

print("\n--- ID sequences (stable id -> raw ids absorbed) ---")
for sid in sorted(smap, key=lambda x: int(x)):
    info = smap[sid]
    print(f"  stable {sid}: {len(info.get('raw_ids', []))} raw ids "
          f"({info.get('raw_ids', [])[:6]}{'...' if len(info.get('raw_ids', [])) > 6 else ''}), "
          f"first_t={info.get('first_t')}, last_t={info.get('last_t')}")

print("\n--- occupancy / inconclusive ---")
print(f"  slot occupancy: {ev.get('slot_occupancy')}")
print(f"  inconclusive entries: {len(ev.get('inconclusive', []))}")
for i in ev.get("inconclusive", []):
    print(f"    {i}")

if FIXED4 is not None:
    fev = json.loads((FIXED4 / "events.json").read_text())
    print("\n--- fixed4 comparison ---")
    print(f"  fixed4 events: {[(e['type'], e['t'], e['track_id']) for e in fev['events']]}")
    print(f"  fixed4 scores: {fev.get('scores')}")
    print(f"  v3     events: {[(e['type'], e['t'], e['track_id']) for e in ev['events']]}")
    print(f"  v3     scores: {ev.get('scores')}")
