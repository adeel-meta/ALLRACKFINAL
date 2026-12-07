"""Calibrate 2-D slot boxes for CAM 04 (Nov-24 video).

Reads the probe detections (cam04cctv-v1, pipeline settings conf 0.25 /
imgsz 960) on full-rack frames t=60 / t=300 / t=615, merges duplicate
detections of the same dumbbell, maps each detection to its old two-row
slot label (so event labels stay comparable), and writes one 2-D box
per dumbbell.

Box rule: detected box expanded by a margin, then clipped at the
midpoint to each neighbouring box centre (same row first, then the
other row), so boxes tile the rack without overlapping. Assignment at
run time is centre-in-box with nearest-box-centre tiebreak.

Honest accounting: a dumbbell gets a box ONLY if it is detected
reliably. B7 (conf 0.261 at t=60, absent at t=300/t=615 even at
conf 0.10) is excluded, same as the two-row file. Any dumbbell never
detected in any probe frame is listed as missing, not forced.
"""
import json
from pathlib import Path

import numpy as np

BASE = Path("/home/hatch/workspace/all-rack")
OUT = BASE / "outputs" / "2dbox"


def load_old_slots():
    d = json.loads((BASE / "slots-cam04-20261124-tworow.json").read_text())
    bounds = {}
    for s in d["slots"]:
        bounds[s["slot"]] = (s["row"], s["label"], s["lo"], s["hi"])
    return d, bounds


def old_slot_of(t, dval, bounds, row_split_d=-25.0):
    row = "B" if dval < row_split_d else "A"
    for si, (r, label, lo, hi) in bounds.items():
        if r == row and lo <= t < hi:
            return si, label
    return None, None


def box_iou(b1, b2):
    x0 = max(b1[0], b2[0]); y0 = max(b1[1], b2[1])
    x1 = min(b1[2], b2[2]); y1 = min(b1[3], b2[3])
    inter = max(0.0, x1 - x0) * max(0.0, y1 - y0)
    a1 = (b1[2] - b1[0]) * (b1[3] - b1[1])
    a2 = (b2[2] - b2[0]) * (b2[3] - b2[1])
    return inter / (a1 + a2 - inter) if (a1 + a2 - inter) > 0 else 0.0


def merge_duplicates(dets, dist_px=5.0, min_iou=0.6):
    """Merge ONLY double detections of one dumbbell: centres within
    dist_px AND box IoU above min_iou. Adjacent distinct dumbbells
    sit 6-11px apart with IoU <= 0.52, so they must NOT merge:
    B6/B7 centres are 6.6px apart (IoU 0.52) and A22/A23 ~11px apart
    (IoU 0.22) — both are two real dumbbells. The one true duplicate
    (old A19/A20, centres 3.6px apart, IoU 0.69) is a single
    dumbbell the model detected twice."""
    dets = sorted(dets, key=lambda r: -r["conf"])
    kept = []
    for d in dets:
        cx, cy = d["centre"]
        hit = None
        for k in kept:
            kcx, kcy = k["centre"]
            if ((cx - kcx) ** 2 + (cy - kcy) ** 2 < dist_px ** 2
                    and box_iou(k["box"], d["box"]) > min_iou):
                hit = k
                break
        if hit is None:
            kept.append(dict(d))
        else:
            b = hit["box"]
            nb = d["box"]
            hit["box"] = [min(b[0], nb[0]), min(b[1], nb[1]),
                          max(b[2], nb[2]), max(b[3], nb[3])]
            hit["centre"] = [(hit["centre"][0] + cx) / 2,
                             (hit["centre"][1] + cy) / 2]
            hit["conf"] = max(hit["conf"], d["conf"])
            hit["merged"] = hit.get("merged", 1) + 1
            hit["merged_with"] = hit.get("merged_with", []) + [
                (d["t"], d["d"])]
    return kept


def nearest_within(dets, cx, cy, max_dist=5.0):
    """Nearest detection within max_dist. 5px on purpose: B6 and B7
    centres are 6.6px apart, so a wider radius would match B7 to B6's
    detections on other frames and fake its stability. True matches
    move <2px across frames."""
    best, bd = None, 1e9
    for d in dets:
        dcx, dcy = d["centre"]
        dist = ((cx - dcx) ** 2 + (cy - dcy) ** 2) ** 0.5
        if dist < bd:
            best, bd = d, dist
    return best if bd <= max_dist else None


def main():
    probe = json.loads((OUT / "probe-detections.json").read_text())
    old, bounds = load_old_slots()
    t60 = [d for d in probe["frame-t60.png"] if d["in_rack_main"]]
    t300 = [d for d in probe["frame-t300.png"] if d["in_rack_main"]]
    t615 = [d for d in probe["frame-t615.png"] if d["in_rack_main"]]
    print(f"t60 in-rack: {len(t60)}, t300: {len(t300)}, t615: {len(t615)}")
    merged = merge_duplicates(t60)
    print(f"after duplicate merge: {len(merged)} distinct dumbbells at t=60")
    for m in merged:
        if m.get("merged", 1) > 1:
            print("  merged duplicate:", m)

    # stability: how many probe frames is each t=60 dumbbell seen in?
    slots = []
    missing = []
    for d in merged:
        cx, cy = d["centre"]
        centres = [(cx, cy)]
        seen = 1
        for other in (t300, t615):
            m = nearest_within(other, cx, cy)
            if m is not None:
                centres.append(tuple(m["centre"]))
                seen += 1
        med = (float(np.median([c[0] for c in centres])),
               float(np.median([c[1] for c in centres])))
        si, label = old_slot_of(d["t"], d["d"], bounds)
        merged_labels = [label]
        for (mt, md) in d.get("merged_with", []):
            msi, mlabel = old_slot_of(mt, md, bounds)
            merged_labels.append(mlabel)
        slots.append({
            "old_slot": si, "label": label, "row": d["d"] < -25.0 and "B" or "A",
            "centre_t60": [round(cx, 1), round(cy, 1)],
            "centre_med": [round(med[0], 1), round(med[1], 1)],
            "box_t60": d["box"], "conf_t60": d["conf"],
            "seen_frames": seen, "t": d["t"], "d": d["d"],
            # a merged double detection spans two old slots: both are
            # the same physical dumbbell (old A19 + A20)
            "merged_old_labels": sorted(set(merged_labels)),
        })
    slots.sort(key=lambda s: (s["row"], s["centre_med"][1]))
    for s in slots:
        print(f"  {s['label']} (old slot {s['old_slot']}) row {s['row']} "
              f"centre {s['centre_med']} conf {s['conf_t60']} "
              f"seen {s['seen_frames']}/3 frames")
    no_label = [s for s in slots if s["label"] is None]
    if no_label:
        print("detections with no old slot (expected: B7 only):",
              [(s["centre_t60"], s["conf_t60"]) for s in no_label])

    # exclude B7: it has NO old slot (the two-row file excludes it) —
    # conf 0.261 at t=60, absent at t=300/t=615. No box for it.
    excluded = []
    kept = []
    for s in slots:
        if s["label"] is None or s["label"] == "B7":
            excluded.append({**s, "label": s["label"] or "B7",
                             "reason": "no old slot (two-row file excludes "
                             "B7): conf 0.261 at t=60, absent at t=300/t=615 "
                             "even at conf 0.10 — not reliably detectable; "
                             "keeping it manufactures phantom takes (same "
                             "as two-row file)"})
        else:
            kept.append(s)
    print(f"kept {len(kept)} boxes, excluded {len(excluded)}: "
          f"{[e['label'] for e in excluded]}")

    # build boxes: expand detected box by margin, clip at midpoints to
    # neighbouring centres (same row by y, then other row by distance)
    MARGIN_FRAC = 0.25
    MARGIN_MIN = 8.0
    boxes = []
    for s in kept:
        x0, y0, x1, y1 = s["box_t60"]
        w, h = x1 - x0, y1 - y0
        mx = max(MARGIN_MIN, w * MARGIN_FRAC)
        my = max(MARGIN_MIN, h * MARGIN_FRAC)
        cx, cy = s["centre_med"]
        # re-centre the expanded box on the median centre, keep size
        bx0, by0 = cx - w / 2 - mx, cy - h / 2 - my
        bx1, by1 = cx + w / 2 + mx, cy + h / 2 + my
        boxes.append({**s, "box": [bx0, by0, bx1, by1]})
    # clip at midpoints between neighbouring centres (per row, sorted by y;
    # near row sorted by t is the same order as y here)
    for row in ("A", "B"):
        idxs = [i for i, b in enumerate(boxes) if b["row"] == row]
        idxs.sort(key=lambda i: boxes[i]["centre_med"][1])
        for k, i in enumerate(idxs):
            cy = boxes[i]["centre_med"][1]
            if k > 0:
                prev_cy = boxes[idxs[k - 1]]["centre_med"][1]
                mid = (prev_cy + cy) / 2
                boxes[i]["box"][1] = max(boxes[i]["box"][1], mid)
            if k < len(idxs) - 1:
                next_cy = boxes[idxs[k + 1]]["centre_med"][1]
                mid = (cy + next_cy) / 2
                boxes[i]["box"][3] = min(boxes[i]["box"][3], mid)
    # clip x-overlap between the two rows: split at midpoint of the
    # closest cross-row centre pair where boxes overlap
    for i, b in enumerate(boxes):
        for j, o in enumerate(boxes):
            if i == j or o["row"] == b["row"]:
                continue
            if (b["box"][0] < o["box"][2] and o["box"][0] < b["box"][2]
                    and b["box"][1] < o["box"][3] and o["box"][1] < b["box"][3]):
                # overlapping boxes across rows: shrink both x-edges to
                # the midpoint of their centres
                mid = (b["centre_med"][0] + o["centre_med"][0]) / 2
                if b["centre_med"][0] < o["centre_med"][0]:
                    b["box"][2] = min(b["box"][2], mid)
                    o["box"][0] = max(o["box"][0], mid)
                else:
                    b["box"][0] = max(b["box"][0], mid)
                    o["box"][2] = min(o["box"][2], mid)
    boxes.sort(key=lambda b: (b["row"], b["centre_med"][1]))
    for i, b in enumerate(boxes):
        b["slot"] = i
        b["box"] = [round(v, 1) for v in b["box"]]
        b["centre"] = b["centre_med"]
    # overlap audit
    n_overlap = 0
    for i, b in enumerate(boxes):
        for j, o in enumerate(boxes):
            if j <= i:
                continue
            if (b["box"][0] < o["box"][2] and o["box"][0] < b["box"][2]
                    and b["box"][1] < o["box"][3] and o["box"][1] < b["box"][3]):
                n_overlap += 1
                print(f"  OVERLAP left: {b['label']} vs {o['label']}")
    print(f"overlapping box pairs after clipping: {n_overlap}")

    def slot_of_box(cx, cy):
        cands = [b for b in boxes
                 if b["box"][0] <= cx <= b["box"][2]
                 and b["box"][1] <= cy <= b["box"][3]]
        if not cands:
            return None
        return min(cands, key=lambda b: (cx - b["centre"][0]) ** 2
                   + (cy - b["centre"][1]) ** 2)["label"]

    # self-consistency: every probe detection must map to its own box.
    # Expected label per old label: the merged A19/A20 double detection
    # maps to the single A19 box. B7 has no box by design; its centre
    # (6.6px from B6's) falls inside B6's box, so B6 or None are both
    # acceptable for a B7 detection — it must NOT create its own slot.
    expect = {}
    for b in boxes:
        for ol in b["merged_old_labels"]:
            expect[ol] = b["label"]
    for fname, dets in (("t60", t60), ("t300", t300), ("t615", t615)):
        ok, miss = 0, []
        for d in dets:
            got = slot_of_box(*d["centre"])
            want = expect.get(old_slot_of(d["t"], d["d"], bounds)[1])
            if want is None:
                # B7 detection: acceptable if it lands in B6 or nowhere
                if got in (None, "B6"):
                    ok += 1
                else:
                    miss.append((d["centre"], "want", "B6|None", "got", got))
            elif got == want:
                ok += 1
            else:
                miss.append((d["centre"], "want", want, "got", got))
        print(f"self-consistency {fname}: {ok}/{len(dets)} detections map "
              f"to their expected box; mismatches: {miss[:6]}")

    out = {
        "video": "test-clips/cam04-20261124-0902-1022.mkv",
        "calibration_frames": {"t60": "frame-t60.png", "t300": "frame-t300.png",
                               "t615": "frame-t615.png"},
        "frame_size": [2560, 1440],
        "rail_start": old["rail_start"],
        "rail_end": old["rail_end"],
        "method": "2-D slot boxes: one box per dumbbell from cam04cctv-v1 "
                  "detections on full-rack native frames (conf 0.25, "
                  "imgsz 960); box = detected box +25% margin, clipped at "
                  "midpoints to neighbouring centres; assignment = "
                  "centre-in-box, nearest-box-centre tiebreak",
        "n_slots": len(boxes),
        "n_row_a": sum(1 for b in boxes if b["row"] == "A"),
        "n_row_b": sum(1 for b in boxes if b["row"] == "B"),
        "slots": [{
            "slot": b["slot"], "label": b["label"], "row": b["row"],
            "box": b["box"], "centre": b["centre"],
            "old_slot": b["old_slot"], "conf_t60": b["conf_t60"],
            "seen_frames": b["seen_frames"],
            "merged_old_labels": b["merged_old_labels"],
        } for b in boxes],
        "excluded": excluded,
        "missing": [{"label": "2 dumbbells never detected",
                     "reason": "rack physically holds 34 dumbbells; only "
                     "32 distinct dumbbells detected at t=60 (33 raw "
                     "detections, one a double detection of the A19/A20 "
                     "dumbbell) and 31 at t=300/t=615. Two dumbbells are "
                     "never detected in any probe frame, presumably "
                     "occluded in the middle section (t 0.26-0.64 gap, "
                     "machine in front of the rack). No boxes forced."}],
        "user_calibration": "rack polygon from "
                            "all-rack/outputs/calibration.json (saved "
                            "2026-12-02) used as the bounding region check "
                            "(32/33 t=60 detections inside it)",
    }
    p = BASE / "slots-cam04-20261124-2dbox.json"
    p.write_text(json.dumps(out, indent=2))
    print(f"wrote {p} with {len(boxes)} boxes "
          f"({out['n_row_a']} A + {out['n_row_b']} B)")


if __name__ == "__main__":
    main()
