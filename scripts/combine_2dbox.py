"""Combine the 2-D box chunk outputs into one full-video event list
for the Nov-24 CAM 04 video (same role as combine_tworow_segments.py
for the rail version).

Reads every complete events.json under outputs/2dbox-full/ (chunk
dirs) plus the gate chunks 7-10 / 10-13 / 60-63 (which live under
outputs/2dbox-gate/ but are copied into 2dbox-full/ by the runner).
Writes outputs/2dbox-full/events_combined.json with:
  - coverage (chunks, samples, time range)
  - per-chunk occupancy/events/scores
  - pipeline_events (all events, sorted by t, with chunk + verdict
    field left as "UNVERIFIED" — fill verdicts only after FRAME
    verification, never from counts alone)
  - adjudicated_scores (from the chunks' applied scoring)
  - verdict_summary skeleton (fill after adjudication)

Usage:
    .venv/bin/python scripts/combine_2dbox.py
"""
import json
from pathlib import Path

BASE = Path("/home/hatch/workspace/all-rack")
FULL = BASE / "outputs" / "2dbox-full"


def chunk_dirs():
    out = []
    for d in sorted(FULL.iterdir()):
        if not d.is_dir() or d.name == "logs":
            continue
        f = d / "events.json"
        if f.exists():
            out.append(d)
    return out


def main():
    chunks = []
    pipeline_events = []
    applied = []
    inconclusive = []
    pending = []
    total_samples = 0
    for d in chunk_dirs():
        j = json.load(open(d / "events.json"))
        if j.get("partial"):
            print(f"[{d.name}] PARTIAL — skipped (re-run this chunk)")
            continue
        seg = j.get("segment_min", [None, None])
        occ = j.get("slot_occupancy", {})
        chunks.append({
            "chunk": d.name,
            "file": f"outputs/2dbox-full/{d.name}/events.json",
            "segment_min": seg,
            "sampled_frames": j.get("sampled_frames"),
            "events_detected": j.get("events_detected"),
            "slot_occupancy": occ,
            "scores": j.get("scores", {}),
            "inconclusive_count": len(j.get("inconclusive", [])),
            "pending_takes": j.get("pending_takes", []),
        })
        total_samples += j.get("sampled_frames", 0)
        for ev in j.get("events", []):
            ev = dict(ev)
            ev["chunk"] = d.name
            ev["verdict"] = "UNVERIFIED"
            pipeline_events.append(ev)
        applied.extend(j.get("applied_scoring_events", []))
        inconclusive.extend(j.get("inconclusive", []))
        pending.extend(j.get("pending_takes", []))
    pipeline_events.sort(key=lambda e: e["t"])
    chunks.sort(key=lambda c: (c["segment_min"][0] if c["segment_min"][0] is not None else 0))
    slots = json.loads((BASE / "slots-cam04-20261124-2dbox.json").read_text())
    cov_min = min((c["segment_min"][0] for c in chunks), default=None)
    cov_max = max((c["segment_min"][1] for c in chunks), default=None)
    out = {
        "clip": "test-clips/cam04-20261124-0902-1022.mkv",
        "video": {"date": "2026-11-24 09:02-10:22", "resolution": "2560x1440",
                  "fps": 28.58, "duration_s": 4827.0,
                  "md5": "47d4929a08af2aed7aff1dc9ca8fb811"},
        "slots_file": "slots-cam04-20261124-2dbox.json",
        "slots": {"count": slots["n_slots"], "row_A": slots["n_row_a"],
                  "row_B": slots["n_row_b"],
                  "excluded": "B7 (unreliable detection, conf 0.261 at "
                  "t=60, absent t=300/t=615) + 2 dumbbells never detected "
                  "(occluded middle section)",
                  "method": slots["method"]},
        "flags": {"process_every": 30, "hold_seconds": 10,
                  "grace_seconds": 300, "carry_window_seconds": 5},
        "coverage": {"chunks": len(chunks), "samples_total": total_samples,
                     "range_s": ([cov_min * 60, cov_max * 60]
                                 if cov_min is not None else None),
                     "note": "2-D box re-run, same chunk boundaries as the "
                     "two-row run where applicable."},
        "chunks": chunks,
        "pipeline_events": pipeline_events,
        "adjudicated_scores": {},
        "verdict_summary": {
            "real_scored_pairs": None,
            "real_events": None,
            "pipeline_events_total": len(pipeline_events),
            "false_or_noise_events": None,
            "unresolved_no_score_impact": None,
            "missings_applied": None,
            "note": "Fill ONLY after frame verification of every event.",
        },
        "inconclusive": inconclusive,
        "pending_takes": pending,
    }
    print("=== 2-D box full-video chunks ===")
    for c in chunks:
        print(f"[{c['chunk']:>10s}] sampled={c['sampled_frames']} "
              f"occ min={c['slot_occupancy'].get('min')} "
              f"max={c['slot_occupancy'].get('max')} "
              f"events={c['events_detected']} scores={c['scores']}")
    print(f"\n=== combined: {len(pipeline_events)} pipeline events, "
          f"{len(applied)} scored (pre-adjudication), "
          f"{len(inconclusive)} inconclusive, {len(pending)} pending ===")
    for ev in pipeline_events:
        print(f"  t={ev['t']:7.1f}s {ev['type']:6s} slot "
              f"{ev.get('slot_label', ev['slot'])} track={ev.get('track_id')} "
              f"chunk={ev.get('chunk')}")
    op = FULL / "events_combined.json"
    op.write_text(json.dumps(out, indent=2))
    print(f"\nwrote {op}")


if __name__ == "__main__":
    main()
