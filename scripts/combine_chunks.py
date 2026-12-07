"""Cross-chunk combine for ALL Rack 2-D box runs.

Problem (proven on 1:01-1:17, 2026-12-03): each chunk is an
independent pipeline run with fresh state. A take in chunk c1 whose
300s grace expires in chunk c2 is left PENDING in c1 (the chunk ends
before the expiry) and c2 starts fresh, so it never scores the -1
MISSING. The combine step must apply the cross-chunk expiry.

Fix: for every take that is PENDING at the end of its chunk (no
RETURN for that take_id in any chunk, and no MISSING already applied
in its own chunk), if take_t + grace <= segment end, apply a -1
MISSING at take_t + grace. The take must ALSO not have been returned
in a later chunk (a RETURN event with the same take_id in any chunk
means it was returned, so no MISSING).

This only scores takes the pipeline actually recorded. It does NOT
invent takes, and it does NOT score a take that was returned. False
positive takes (if any) would also get a -1 here — which is why the
departure gate (v3) must eliminate them at the source first.

Usage:
  .venv/bin/python scripts/combine_chunks.py \
      outputs/2dbox-61p33-77m c1 c2 c3 c4 \
      --segment-end-min 77.0 --grace-seconds 300 \
      --out outputs/2dbox-61p33-77m/events.json
"""
import argparse
import json
from pathlib import Path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("base", help="run dir containing chunk subdirs")
    ap.add_argument("chunks", nargs="+", help="chunk dir names, in order")
    ap.add_argument("--segment-end-min", type=float, required=True)
    ap.add_argument("--grace-seconds", type=float, default=300.0)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    base = Path(args.base)
    seg_end = args.segment_end_min * 60.0
    events = []
    applied = []
    scores = {}
    inconclusive = []
    pending = []
    sampled_total = 0

    # Collect all takes (by global take id) and all returns.
    takes = {}      # global_take_id -> take event dict
    returned = set()  # global take ids that got a RETURN
    # stable_id_map: merged across chunks (union of raw_ids per stable
    # id). Stable 1 is the phone-man in every chunk (first track), so
    # it merges cleanly. Other ids may collide across chunks (different
    # people under the same id in different chunks) — the merged map is
    # only used for phone-man identification and ID-sequence reporting,
    # not for scoring.
    smap = {}
    for chunk in args.chunks:
        d = json.loads((base / chunk / "events.json").read_text())
        sampled_total += d.get("sampled_frames", 0)
        for sid, info in d.get("stable_id_map", {}).items():
            cur = smap.setdefault(sid, {"raw_ids": [],
                                        "first_t": info.get("first_t"),
                                        "last_t": info.get("last_t")})
            for r in info.get("raw_ids", []):
                if r not in cur["raw_ids"]:
                    cur["raw_ids"].append(r)
            if info.get("first_t") is not None and (
                    cur["first_t"] is None
                    or info["first_t"] < cur["first_t"]):
                cur["first_t"] = info["first_t"]
            if info.get("last_t") is not None and (
                    cur["last_t"] is None
                    or info["last_t"] > cur["last_t"]):
                cur["last_t"] = info["last_t"]
        for ev in d.get("events", []):
            ev = dict(ev)
            ev["chunk"] = chunk
            events.append(ev)
            gid = ev.get("global_take_id", ev.get("take_id"))
            if ev["type"] == "TAKE":
                takes[gid] = ev
            elif ev["type"] == "RETURN":
                returned.add(ev.get("take_id"))
        applied.extend(d.get("applied_scoring_events", []))
        for rec in d.get("applied_scoring_events", []):
            tid = str(rec["track_id"])
            scores[tid] = scores.get(tid, 0) + rec["delta"]
        inconclusive.extend(d.get("inconclusive", []))
        for tk in d.get("pending_takes", []):
            tk = dict(tk)
            tk["chunk"] = chunk
            pending.append(tk)

    # Cross-chunk grace expiry: a pending take with no RETURN whose
    # grace expires inside the segment gets -1 MISSING at expiry.
    # (A take already scored MISSING inside its own chunk is not in
    # pending_takes, so it is not double-counted.)
    cross_applied = []
    for tk in pending:
        gid = tk.get("take_id")
        # The chunk-local take_id is per-chunk; match a RETURN by
        # (track_id, take_t) instead — a RETURN for the same person
        # and the same take time means this take was returned.
        was_returned = any(
            ev["type"] == "RETURN"
            and ev.get("track_id") == tk.get("track_id")
            and abs(ev.get("take_t", ev.get("t", 0)) - tk["t"]) < 1.0
            for ev in events)
        if was_returned:
            continue
        expiry = tk["t"] + args.grace_seconds
        if expiry > seg_end:
            continue  # grace expires after the segment ends
        tid = str(tk["track_id"])
        scores[tid] = scores.get(tid, 0) - 1
        rec = {"track_id": tk["track_id"], "kind": "MISSING",
               "delta": -1, "take_id": tk["take_id"],
               "slot": tk.get("slot"), "t": round(expiry, 1),
               "cross_chunk": True}
        applied.append(rec)
        cross_applied.append(rec)

    events.sort(key=lambda e: e["t"])
    out = {
        "base": str(base),
        "chunks": args.chunks,
        "segment_end_min": args.segment_end_min,
        "grace_seconds": args.grace_seconds,
        "sampled_frames": sampled_total,
        "events_detected": len(events),
        "scores": scores,
        "applied_scoring_events": applied,
        "cross_chunk_missing_applied": cross_applied,
        "events": events,
        "inconclusive": inconclusive,
        "pending_takes": pending,
        "stable_id_map": smap,
    }
    Path(args.out).write_text(json.dumps(out, indent=2))
    print(f"combined {len(events)} events, {len(applied)} scoring "
          f"records, scores={scores}")
    print(f"cross-chunk MISSING applied: {len(cross_applied)}")
    for rec in cross_applied:
        print(f"  track {rec['track_id']} take {rec['take_id']} "
              f"-1 at t={rec['t']}")
    print(f"wrote {args.out}")


if __name__ == "__main__":
    main()
