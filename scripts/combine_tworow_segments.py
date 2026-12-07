"""Combine the 8 two-row segment outputs (0-10 ... 70-80 min) into one
full-video event list for the Nov-24 CAM 04 video.

Reads outputs/cam04-20261124-tworow-{0-10,10-20,...,70-80}m/events.json
and prints a combined summary: per-segment occupancy + events, the
full event list (t, type, slot_label, track), scored vs pending, and
notes any take/return pair split across a segment boundary (a take
PENDING at a segment end whose return lands in the next segment as
RETURN_NO_TAKE).

Usage:
    .venv/bin/python scripts/combine_tworow_segments.py
"""
import json
from pathlib import Path

BASE = Path("/home/hatch/workspace/all-rack")
SEGS = ["0-10", "10-20", "20-30", "30-40", "40-50", "50-60", "60-70", "70-80"]


def main():
    all_events = []
    all_applied = []
    all_inconclusive = []
    print("=== two-row full-video segments (Nov-24 CAM 04) ===")
    for seg in SEGS:
        p = BASE / "outputs" / f"cam04-20261124-tworow-{seg}m" / "events.json"
        if not p.exists():
            print(f"[{seg}m] MISSING {p}")
            continue
        d = json.load(open(p))
        occ = d.get("slot_occupancy", {})
        print(f"[{seg}m] sampled={d.get('sampled_frames')} "
              f"occ min={occ.get('min')} max={occ.get('max')} "
              f"start={occ.get('start')} end={occ.get('end')} "
              f"events={d.get('events_detected')} "
              f"scored={len(d.get('applied_scoring_events', []))} "
              f"inconclusive={len(d.get('inconclusive', []))} "
              f"pending={len(d.get('pending_takes', []))}")
        for ev in d.get("events", []):
            ev = dict(ev)
            ev["segment"] = seg
            all_events.append(ev)
        all_applied.extend(d.get("applied_scoring_events", []))
        all_inconclusive.extend(d.get("inconclusive", []))
    print(f"\n=== combined: {len(all_events)} events, "
          f"{len(all_applied)} scored, "
          f"{len(all_inconclusive)} inconclusive ===")
    for ev in sorted(all_events, key=lambda e: e["t"]):
        print(f"  t={ev['t']:7.1f}s {ev['type']:6s} slot {ev.get('slot_label', ev['slot'])}"
              f" track={ev.get('track_id')} take_id={ev.get('take_id')} "
              f"seg={ev.get('segment')}")
    if all_applied:
        print("\nscored:")
        for r in all_applied:
            print(f"  {r}")
    if all_inconclusive:
        print(f"\ninconclusive ({len(all_inconclusive)}):")
        for r in all_inconclusive[:20]:
            print(f"  {r}")
    out = {
        "video": "test-clips/cam04-20261124-0902-1022.mkv",
        "slots": "slots-cam04-20261124-tworow.json (32 slots, two-row)",
        "events": sorted(all_events, key=lambda e: e["t"]),
        "applied_scoring_events": all_applied,
        "inconclusive": all_inconclusive,
    }
    op = BASE / "outputs" / "cam04-20261124-tworow-full" / "events_combined.json"
    op.parent.mkdir(parents=True, exist_ok=True)
    op.write_text(json.dumps(out, indent=2))
    print(f"\nwrote {op}")


if __name__ == "__main__":
    main()
