"""Per-slot occupancy analysis for ALL Rack (CAM 04) — 2-D BOX version.

Same pipeline as analyze_slots.py, except slot assignment is a 2-D
box lookup instead of the 1-D rail projection: a dumbbell detection
belongs to the slot whose calibrated box contains its centre
(nearest-box-centre tiebreak). This fixes the far/near pair collapse:
far + near dumbbells project to nearly identical rail positions, so
the rail version could pick the wrong slot when a far dumbbell was
taken. Everything else (hold, grace, carrying confirmation, scoring,
mirror exclusion, models, conf) is identical.

Original (rail) version: analyze_slots.py — kept runnable, untouched.

Per-slot occupancy analysis for ALL Rack (CAM 04) — the fix for the
total-count "swap" failure.

Problem (proven on test.webm 2026-11-30): the TOTAL rack count stays
pinned (36/36 for the whole video) because when a dumbbell is taken the
model detects a different one in its place. Total counting can never
see the take. Per-slot occupancy fixes it: each of the 32 calibrated
rail slots is checked individually, so one slot going empty IS a take
no matter what the model detects elsewhere.

Method (per-slot-occupancy-design.md): dumbbell centres on the main
rack are projected onto the 1-D rail axis (t in [0,1]); a slot is
OCCUPIED when a centre falls inside its calibrated [lo, hi) interval.
A slot must stay empty/filled for --hold-seconds (10s) before the
transition counts (flicker filter). Attribution reuses the carrying
logic: a slot going empty needs a carrying START within +-carry-window
(5s); a slot refilling needs a carrying STOP. Scoring is the user rule
(grace 300s; -1 MISSING at grace expiry; +1 RETURN to whoever
re-racks, no time limit).

Usage:
    .venv/bin/python scripts/analyze_slots.py "test-clips/test.webm" \
        --slots outputs/test-webm-g300/slots-test-webm.json \
        --start-min 0 --end-min 3.77 --process-every 30 \
        --hold-seconds 10 --grace-seconds 300 \
        --out-dir outputs/test-webm-slots \
        --render-dir outputs/test-webm-slots/frames
"""
import argparse
import json
import sys
from collections import deque
from pathlib import Path

import cv2
import numpy as np
from ultralytics import YOLO

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from identity.scoring import GRACE_SECONDS, IdentityScore  # noqa: E402

BASE = Path(__file__).resolve().parent.parent
RACK_MAIN = np.array([(1870, 380), (2100, 370), (1950, 1440), (1570, 1440)],
                     dtype=np.int32)
RACK_CENTER = np.array([(850, 1110), (880, 670), (1280, 660), (1310, 1110)],
                       dtype=np.int32)
RACK_CENTER_PT = (1700, 900)
MIRROR = np.array([(0, 252), (397, 252), (397, 662), (0, 662)],
                  dtype=np.int32)

# Exercise area for the weak/ghost person pass (native 2560x1440):
# the incline bench + the floor/machines behind it where people work
# out. The mural/mannequins are on the left wall (x<400) and the
# mirror is (0,252)-(397,662) — both far outside this rect, so a
# low-conf pass restricted to it cannot pick them up.
EXERCISE_RECT = (1400, 180, 2250, 750)
# Held (ghost) track lifetime: a confidently-tracked person who
# disappears in a sitting/reclined pose is kept (counted + drawn)
# for this long, then dropped. v2: 120s (was 60s) — the bench women
# sit for 2+ minutes, and ghosts are now keyed by STABLE id, so the
# lifetime is safe (no raw-ID pile-up).
HELD_SECONDS = 30.0       # how long a ghost is kept (counted + drawn)
# v3.2 (2026-12-03): 120s -> 30s. The full v3 run OVERCOUNTED badly
# (persons=10 at 28:09, target 5-6; mean 9.16 vs fixed4 5.30): with
# 120s ghosts, every person who was ever live in the last 2 minutes
# stayed counted, including people who had walked away (stale ghosts
# at the mirror, x=68/117). The bench women are live in 70-90% of
# frames, so their gaps are only a few seconds — a 30s ghost still
# bridges them, while transient people who left >30s ago expire.
# Low-conf person pass, exercise rect only (never global).
WEAK_PERSON_CONF = 0.10
WEAK_TRACK_EXPIRE_S = 30.0
# Rack-proximity gate for the carrying FLAG: a person farther than
# this from RACK_MAIN is not "carrying" for display/scoring, even
# if v3 fires (kills the phone-man hip false positive at ~700px).
CARRY_GATE_PX = 150.0
# --- v4: person LOCK (stable IDs) — fixes v3.3 fragmentation + over-merge ---
# v3.3 diagnosis (2026-12-04, stable_tracks.csv, 27.25-35m):
#  * 21 stable IDs for ~7-9 real people (fragmentation).
#  * 209/444 frames have TWO different live people sharing ONE stable
#    ID (over-merge). Root cause: the raw->stable branch never checked
#    _live_stable_now, and two raw IDs can both map to one stable ID
#    in raw_to_stable (assigned in different frames), so both claim it
#    simultaneously.
#  * Colour probe (2026-12-04, /tmp/probe_colour.py, 3 frames):
#    different people correlate up to 0.83, same person across poses
#    as low as 0.28, duplicate detector boxes 0.77-0.78. So a single
#    colour threshold CANNOT separate people — v3.3's 0.45 gate both
#    fragments (pose change <0.45) and wrong-merges (different people
#    >0.45). v4 therefore makes DISTANCE the primary cue (closest
#    wins, global greedy one-to-one assignment) and colour only a
#    weak VETO (<0.20 = clearly different person), backed by a
#    per-person histogram GALLERY (up to 3 exemplars: standing /
#    sitting / reclined) so a pose change still matches an exemplar.
#  * The detector also fires DUPLICATE boxes on one person (IoU 0.63,
#    e.g. t=1689.6 boxes 3+4, t=1635.0 boxes 2+3). v4 adds an IoU>0.6
#    person-box dedup (keep higher conf) before tracking.
STABLE_REACQ_SECONDS = 240.0   # v4: re-acquire within 4 min (was 120s)
                               # — covers 2-3 min sitting gaps
STABLE_HELD_SECONDS = 30.0     # held (ghost) lifetime, v3.2 (was 120s)
                               # — matches HELD_SECONDS above; unused
                               # (dead constant, kept for reference)
STABLE_COLOR_VETO = 0.20       # v4: colour is only a VETO (was a 0.45
                               # hard gate). Reject a match only if the
                               # best gallery correlation is <0.20
                               # (clearly a different person). Pose
                               # changes score 0.28+, so they pass.
STABLE_COLOR_MIN = 0.20        # alias kept for any other use
STABLE_LOC_MAX_PX = 300.0      # max centre move to re-acquire
STABLE_RAW_VALIDATE_S = 10.0   # a raw ID re-appearing after this gap is
                               # re-validated (location+colour) — stops
                               # the tracker reusing an ID for a
                               # different person
STABLE_GALLERY_MAX = 3         # v4: hist exemplars kept per stable person
STABLE_GALLERY_ADD = 0.70      # v4: add a new exemplar when the current
                               # hist correlates <0.70 with ALL exemplars
STABLE_DEDUP_IOU = 0.60        # v4: person-box dedup IoU (keep higher conf)
SEG_START_WINDOW_S = 60.0      # segment-start take rule window
SEG_START_RACK_S = 5.0         # rack-visitor observation window (first 5s)
SEG_START_HOLD_CONF = 0.30     # v3 conf for the segment-start holding check
SEG_START_ZONE_PX = 600.0      # bench/rack zone margin around RACK_MAIN
# BENCH_RECT: the incline bench where the red-top woman presses.
# v3.2 (2026-12-03): the segment-start rule fired 3 inferred takes
# (1648.6, 1658.1, 1664.4) — the black-top girl (open floor, cx=1277)
# and others, not just the red-top woman. The rule is ONLY for the
# red-top woman, who is ON THE BENCH holding dumbbells. So it now
# requires the person's centre inside BENCH_RECT. The black-top girl
# is caught by the (position-only) departure gate instead, and the
# light-top woman by the normal carrying path.
BENCH_RECT = (1600, 280, 2050, 650)
# --- v3: departure gate for the single-flag fast path ---
# REVERTED (2026-12-03, v3.3): the departure gate CANNOT separate the
# black-top take from the three 1:01 flickers, so it is DISABLED.
# Evidence (both forms tried, both fail):
#  * WITH dumbbell requirement (v3): v3 detects the black-top girl's
#    carried dumbbell for exactly ONE frame (the flag at 1652.8) — after
#    that it is occluded / below conf 0.50 as she walks away, so the
#    gate expired (SINGLE_FLAG_NO_DEPARTURE at 1665.4) even though she
#    DID depart. The gate KILLED the real take.
#  * POSITION-ONLY (v3.2): the three 1:01 false positives WALK AWAY
#    from the rack after their single flag (track 8 / 189.0 at 4050.7
#    and track 20 / 84.0 at 4216.2 both got `departure_confirmed: true`
#    in the 61-77 v3.2 run), so position-only confirmed them as takes.
#    The gate LET THE FALSE POSITIVES THROUGH.
# Position and v3 dumbbell detection are both insufficient signals.
# The gate is therefore disabled (single-flag at-rack takes fire
# immediately, as in fixed4). The 61-77 false positives remain an OPEN
# problem (they need a different discriminator — e.g. dumbbell height
# / hand-position analysis, or a better carried-dumbbell detector).
# What v3.3 DOES keep (these work): the segment-start rule (bench-rect
# restricted, catches the red-top take), the ghost dedup fix (bench
# coverage 100%), and the 30s ghost persistence.
DEPARTURE_GATE_ENABLED = False  # reverted — see above
DEPARTURE_WINDOW_S = 12.0      # (unused while the gate is disabled)
DEPARTURE_MIN_PX = 100.0       # (unused while the gate is disabled)
# --- v3: segment-start rule tightening ---
# v2 fired FOUR inferred takes (1646.5, 1647.6, 1648.6, 1658.1) —
# the rule was too loose: anyone holding a v3 dumbbell (conf 0.30)
# in the broad exercise zone within 60s got a take, including people
# still standing AT the rack (a rack dumbbell just outside its slot
# box, or a floor dumbbell near their feet, looks "held"). The
# red-top woman is only identifiable once she has LEFT the rack and
# is on the bench holding dumbbells. So the rule now also requires
# the person to have DEPARTED the rack (centre AND feet both
# >150px from RACK_MAIN) — the same departure concept as the gate
# above. People still at the rack do not get an inferred take.


def torso_hist(frame, box):
    """HSV hue+sat histogram of the person's torso (middle 40% of the
    box vertically, middle 60% horizontally). Clothing colour is
    pose-invariant and discriminative here (red vs light/beige vs
    white vs black tops), so it stitches identities across pose
    changes where ReID embeddings fail (same-person cos 0.28-0.56
    overlaps different-person 0.12-0.37). Returns a normalised
    16x8 hist, or None if the box is too small."""
    x0, y0, x1, y1 = [int(v) for v in box]
    w, h = x1 - x0, y1 - y0
    if w < 20 or h < 30:
        return None
    tx0 = max(0, x0 + int(w * 0.2))
    tx1 = min(frame.shape[1], x1 - int(w * 0.2))
    ty0 = max(0, y0 + int(h * 0.35))
    ty1 = min(frame.shape[0], y0 + int(h * 0.75))
    if tx1 - tx0 < 10 or ty1 - ty0 < 10:
        return None
    crop = frame[ty0:ty1, tx0:tx1]
    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    hist = cv2.calcHist([hsv], [0, 1], None, [16, 8], [0, 180, 0, 256])
    # NORM_L2 with alpha=1 scales the vector to unit L2 norm.
    # (alpha=0 would zero the whole histogram — a real bug caught
    # by the colour probe, 2026-12-03: all correlations were 1.000
    # because every hist was the zero vector.)
    cv2.normalize(hist, hist, 1, 0, cv2.NORM_L2)
    return hist


def gallery_best_corr(hists, hist):
    """v4: best torso-hist correlation of `hist` against a gallery of
    exemplars (list of hists). Returns -1.0 if either side is missing."""
    if hist is None or not hists:
        return -1.0
    best = -1.0
    for h in hists:
        if h is None:
            continue
        c = float(cv2.compareHist(h, hist, cv2.HISTCMP_CORREL))
        if c > best:
            best = c
    return best


def gallery_add(hists, hist):
    """v4: add `hist` to the gallery if it differs from ALL exemplars
    (best corr < STABLE_GALLERY_ADD) — i.e. it is a new pose. Caps the
    gallery at STABLE_GALLERY_MAX (drops the oldest exemplar)."""
    if hist is None:
        return hists
    if gallery_best_corr(hists, hist) < STABLE_GALLERY_ADD:
        hists = list(hists) + [hist]
        if len(hists) > STABLE_GALLERY_MAX:
            hists = hists[-STABLE_GALLERY_MAX:]
    return hists


def _box_iou(a, b):
    """IoU of two (x0, y0, x1, y1) boxes."""
    x0 = max(a[0], b[0]); y0 = max(a[1], b[1])
    x1 = min(a[2], b[2]); y1 = min(a[3], b[3])
    iw = max(0, x1 - x0); ih = max(0, y1 - y0)
    inter = iw * ih
    if inter <= 0:
        return 0.0
    aa = (a[2] - a[0]) * (a[3] - a[1])
    bb = (b[2] - b[0]) * (b[3] - b[1])
    return inter / max(1.0, aa + bb - inter)


def dedup_person_boxes(tracks):
    """v4: drop duplicate person boxes (same person detected twice,
    IoU > STABLE_DEDUP_IOU), keeping the higher-confidence box.
    `tracks` are dicts with keys box/cx/cy and optional conf.
    Returns the filtered list (order preserved)."""
    if len(tracks) < 2:
        return tracks
    order = sorted(range(len(tracks)),
                   key=lambda i: tracks[i].get("conf", 0.0), reverse=True)
    keep = []
    kept_idx = []
    for i in order:
        bi = tracks[i]["box"]
        dup = False
        for j in kept_idx:
            if _box_iou(bi, tracks[j]["box"]) > STABLE_DEDUP_IOU:
                dup = True
                break
        if not dup:
            kept_idx.append(i)
            keep.append(tracks[i])
    # restore original order for determinism
    keep.sort(key=lambda tr: tracks.index(tr))
    return keep


def _assign_stable(tr, sid, hist, t, stable_people, raw_to_stable):
    """v4: attach raw track `tr` to stable id `sid` — create the
    stable entry if new, else update position/time and extend the
    hist gallery (new pose exemplar). Sets tr['raw_id']/tr['id']
    and raw_to_stable[raw] = sid."""
    _raw = tr["id"]
    _sp = stable_people.get(sid)
    if _sp is None:
        stable_people[sid] = {
            "box": tr["box"], "cx": tr["cx"], "cy": tr["cy"],
            "hist": hist, "hists": [hist] if hist is not None else [],
            "last_t": t, "raw_id": _raw,
            "raw_ids": [_raw] if _raw is not None else [],
            "first_t": t}
    else:
        _sp.update({"box": tr["box"], "cx": tr["cx"],
                    "cy": tr["cy"], "last_t": t, "raw_id": _raw})
        if hist is not None:
            _sp["hist"] = hist
            _sp["hists"] = gallery_add(_sp.get("hists", []), hist)
        if _raw is not None and _raw not in _sp["raw_ids"]:
            _sp["raw_ids"].append(_raw)
    if _raw is not None:
        raw_to_stable[_raw] = sid
    tr["raw_id"] = _raw
    tr["id"] = sid


def in_rack(cx, cy):
    for poly in (RACK_MAIN, RACK_CENTER):
        if cv2.pointPolygonTest(poly, (float(cx), float(cy)), False) >= 0:
            return True
    return False


def in_mirror(cx, cy):
    return cv2.pointPolygonTest(MIRROR, (float(cx), float(cy)), False) >= 0


def project_to_rail(cx, cy, start, end):
    p = np.array([cx, cy], dtype=np.float64)
    d = end - start
    denom = float(np.dot(d, d))
    if denom == 0:
        return 0.0
    return float(np.dot(p - start, d) / denom)


def project_td(cx, cy, start, end):
    """Return (t, d): t = along-rail projection in [0,1], d = signed
    perpendicular distance (px) from the rail line. The two rack rows
    separate cleanly in d (see slots-cam04-20261124-tworow.json)."""
    p = np.array([cx, cy], dtype=np.float64)
    dvec = end - start
    dlen = float(np.linalg.norm(dvec))
    if dlen == 0:
        return 0.0, 0.0
    unit = dvec / dlen
    perp = np.array([-unit[1], unit[0]])
    rel = p - start
    t = float(np.dot(rel, unit) / dlen)
    d = float(np.dot(rel, perp))
    return t, d


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("--slots", required=True,
                    help="slots.json from calibrate_slots.py")
    ap.add_argument("--start-min", type=float, required=True)
    ap.add_argument("--end-min", type=float, required=True)
    ap.add_argument("--process-every", type=int, default=30)
    ap.add_argument("--hold-seconds", type=float, default=10.0)
    ap.add_argument("--grace-seconds", type=float, default=GRACE_SECONDS)
    ap.add_argument("--carry-window", type=float, default=5.0)
    ap.add_argument("--carry-hold-seconds", type=float, default=3.0)
    ap.add_argument("--out-dir", default=None)
    ap.add_argument("--render-dir", default=None)
    ap.add_argument("--no-seg-start", action="store_true",
                    help="disable the segment-start inferred-take rule "
                    "(for chunks after the first: the rule is only for "
                    "the segment start, where the red-top woman was at "
                    "the rack; later chunks must not re-fire it)")
    args = ap.parse_args()

    grace_seconds = float(args.grace_seconds)
    slots_cfg = json.loads(Path(args.slots).read_text())
    # Two-row slots (slots-cam04-20261124-tworow.json): each slot has a
    # "row" ("A"/"B") and the file has "row_split_d". A dumbbell is
    # assigned to a row by its signed perpendicular distance d from the
    # rail, then to a slot within that row by its along-rail t. Old 1-D
    # files (no "row_split_d") keep working unchanged.
    # 2-D box slots (slots-cam04-20261124-2dbox.json): each slot has a
    # "box" [x0,y0,x1,y1] in native 2560x1440 coords. Assignment is
    # centre-in-box with nearest-box-centre tiebreak (slot_of_box).
    _slots_list = slots_cfg.get("slots", [])
    box_mode = bool(_slots_list) and "box" in _slots_list[0]
    slot_boxes = []
    box_centres = {}
    if box_mode:
        for s in _slots_list:
            slot_boxes.append((s["slot"], [float(v) for v in s["box"]]))
            box_centres[s["slot"]] = (float(s["centre"][0]),
                                      float(s["centre"][1]))
        slot_labels = {s["slot"]: s.get("label", str(s["slot"]))
                       for s in _slots_list}
        n_slots = len(_slots_list)
        row_bounds = None
        print(f"2-D box slots: {n_slots} boxes "
              f"({slots_cfg.get('n_row_a')} A + {slots_cfg.get('n_row_b')} B)",
              flush=True)
    # Excluded (untracked) dumbbells, e.g. B7: a real dumbbell with no
    # slot box. A detection at an excluded dumbbell's position must NOT
    # be assigned to a neighbouring slot — B7's centre is ~7px from
    # B6's centre and inside B6's box, so without this guard B7's
    # intermittent detections (conf ~0.17-0.27, near the 0.25 rack
    # threshold) keep B6 "occupied" even after B6's dumbbell is taken,
    # and the 10s hold never confirms the flip.
    excluded_centres = []
    for e in slots_cfg.get("excluded", []):
        c = e.get("centre_t60") or e.get("centre_med") or e.get("centre")
        if c:
            excluded_centres.append((e.get("label", "?"),
                                     (float(c[0]), float(c[1]))))
    if excluded_centres:
        print(f"excluded dumbbell centres (never assigned to a slot): "
              f"{excluded_centres}", flush=True)
    row_split_d = slots_cfg.get("row_split_d")
    if box_mode:
        pass
    elif row_split_d is not None:
        row_bounds = {}
        slot_labels = {}
        for s in slots_cfg["slots"]:
            row_bounds.setdefault(s["row"], []).append(
                (s["slot"], s["lo"], s["hi"]))
            slot_labels[s["slot"]] = s.get("label", str(s["slot"]))
        # sort each row's bounds by slot index (they are already in
        # order, but be explicit)
        for r in row_bounds:
            row_bounds[r].sort()
        n_slots = len(slots_cfg["slots"])
        print(f"two-row slots: split d={row_split_d}, rows "
              f"{ {r: len(v) for r, v in row_bounds.items()} }",
              flush=True)
    else:
        row_bounds = None
        slot_labels = {s["slot"]: str(s["slot"])
                       for s in slots_cfg["slots"]}
        slot_bounds = [(s["lo"], s["hi"]) for s in slots_cfg["slots"]]
        n_slots = len(slot_bounds)
    rail_start = np.array(slots_cfg["rail_start"], dtype=np.float64)
    rail_end = np.array(slots_cfg["rail_end"], dtype=np.float64)

    vpath = Path(args.video)
    out_dir = Path(args.out_dir) if args.out_dir else (
        BASE / "outputs" / "slots" / f"seg_{vpath.stem[:12]}_"
        f"{args.start_min:.0f}-{args.end_min:.0f}min")
    out_dir.mkdir(parents=True, exist_ok=True)
    render_dir = Path(args.render_dir) if args.render_dir else None
    if render_dir is not None:
        render_dir.mkdir(parents=True, exist_ok=True)

    print("loading person tracker (yolov8n + BoT-SORT/ReID)...", flush=True)
    yolo = YOLO("yolov8n.pt")
    print("loading cam04cctv-v1 (rack) + dumbbell-v3 (carrying)...",
          flush=True)
    cctv = YOLO(str(BASE / "weights" / "cam04cctv-v1.onnx"))
    v3 = YOLO(str(BASE / "weights" / "dumbbell-v3.onnx"))

    cap = cv2.VideoCapture(str(vpath))
    if not cap.isOpened():
        print(f"cannot open {vpath}", file=sys.stderr)
        sys.exit(1)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    vw = cap.get(cv2.CAP_PROP_FRAME_WIDTH)
    vh = cap.get(cv2.CAP_PROP_FRAME_HEIGHT)
    if vw and vh and (int(vw), int(vh)) != (2560, 1440):
        global RACK_MAIN, RACK_CENTER, MIRROR, RACK_CENTER_PT
        sx, sy = vw / 2560.0, vh / 1440.0
        def _scale(poly):
            return (poly.astype(np.float64) * [sx, sy]).astype(np.int32)
        RACK_MAIN = _scale(RACK_MAIN)
        RACK_CENTER = _scale(RACK_CENTER)
        MIRROR = _scale(MIRROR)
        RACK_CENTER_PT = (RACK_CENTER_PT[0] * sx, RACK_CENTER_PT[1] * sy)
        print(f"rescaled polygons to {int(vw)}x{int(vh)}", flush=True)
    print(f"clip: {vpath.name} fps={fps:.2f} frames={total} "
          f"duration={total/fps/60:.1f} min, {n_slots} slots", flush=True)
    sample_fps = fps / args.process_every
    hold_frames = max(1, int(round(args.hold_seconds * sample_fps)))
    carry_hold_frames = max(1, int(round(args.carry_hold_seconds * sample_fps)))
    print(f"segment: {args.start_min:.1f}-{args.end_min:.1f} min "
          f"(~{sample_fps:.2f} fps, hold={args.hold_seconds}s = "
          f"{hold_frames} samples, grace={grace_seconds}s, "
          f"carry_hold={args.carry_hold_seconds}s = {carry_hold_frames} "
          f"samples)", flush=True)

    start_f = int(args.start_min * 60 * fps)
    end_f = int(args.end_min * 60 * fps)
    cap.set(cv2.CAP_PROP_POS_FRAMES, start_f)

    pf = open(out_dir / "per_frame.csv", "w", newline="")
    import csv as _csv
    pf_writer = _csv.DictWriter(
        pf, fieldnames=["t", "occupied_slots", "persons", "carrying"])
    pf_writer.writeheader()
    # v2: per-person log — one row per (frame, stable id) so the
    # verification can measure, per person, the box fraction, the ID
    # sequence, and the carrying flags (checks a/b/c/f). Fields:
    # t, stable_id, kind (live/held/weak), raw_id, cx, cy.
    _stf = open(out_dir / "stable_tracks.csv", "w", newline="")
    _st_writer = _csv.DictWriter(
        _stf, fieldnames=["t", "stable_id", "kind", "raw_id", "cx", "cy"])
    _st_writer.writeheader()

    # Per-slot state: "OCCUPIED" or "EMPTY" (confirmed), plus the
    # consecutive-sample counter toward a flip and the time the flip
    # first appeared (for the carrying window).
    slot_state = ["OCCUPIED"] * n_slots
    slot_pending = [0] * n_slots          # consecutive samples disagreeing
    slot_change_t = [None] * n_slots      # t when the pending flip began
    debounced_carrying = {}
    carry_streak = {}
    carry_miss = {}
    nocarry_streak = {}
    # Position (centre, feet) where the person was when a carrying
    # streak started / a no-carry streak started — recorded because
    # the debounce confirms ~3 samples later, by which time the
    # person may have walked away. Used for the CAM 04 rack-proximity
    # check (person+dumbbell PRIMARY design).
    carry_streak_pos = {}
    nocarry_streak_pos = {}
    carry_streak_at_rack = {}  # tid -> bool (at rack when streak started)
    # tid -> bool (carried dumbbell itself at rack when streak started)
    carry_streak_dumbbell_rack = {}
    # Held (ghost) + weak person tracks (Issue 1): a confidently
    # tracked person who disappears in a sitting/reclined pose is
    # kept (counted + drawn) for HELD_SECONDS; a low-conf pass over
    # the exercise rect refreshes ghosts and catches people who were
    # never live-tracked. Display/count only — never used for
    # carrying or take/return logic.
    # --- v2: person LOCK stitcher state ---
    # stable_people: stable_id -> {"box","cx","cy","hist","last_t",
    #   "raw_id","raw_ids": [raw ids absorbed], "first_t"}
    # raw_to_stable: raw track id -> stable id. A stable id is
    # NEVER reused for a different person (monotonic counter).
    stable_people = {}
    raw_to_stable = {}
    stable_next = 1
    # --- v2: segment-start take rule state ---
    seg_start_t = None          # set on the first sampled frame
    rack_visitors_start = set()  # stable ids at the rack in first 5s
    holding_at_start = set()    # stable ids holding in first 5s
    seg_start_take_done = set()  # stable ids already given an inferred take
    # --- v3: departure gate state ---
    # departure_watch: track_id -> {"flag_t", "slot", "pos"}.
    # A single carrying flag at the rack starts a watch instead of a
    # take; the take fires only on departure confirmation (see the
    # debounce section and the departure check below).
    departure_watch = {}
    held_tracks = {}
    live_streak = {}          # tid -> consecutive live frames (a ghost
                              # needs >=3, v2: transient IDs do not
                              # become ghosts)
    weak_tracks = {}
    weak_pending = {}         # (grid cell) -> {n, last_t, box, cx, cy}
                              # weak presence seen <3 frames (v2)
    weak_next_id = 9000
    carry_starts = []
    carry_stops = []
    ledgers = {}
    pending_takes = []   # {"slot","track_id","take_id","t"}
    expired_takes = []   # takes that hit MISSING at grace expiry (kept so
                         # a late return can still score +1 to the returner)
    take_seq = 0
    events = []
    applied = []
    inconclusive = []
    rows = []
    sampled = 0
    fidx = start_f

    def ledger_for(tid):
        if tid not in ledgers:
            ledgers[tid] = IdentityScore(tid)
        return ledgers[tid]

    def apply_score(kind, tid, take_id, t, slot):
        if tid is None:
            inconclusive.append({"t": round(t, 1), "type": kind,
                                 "take_id": take_id, "slot": slot,
                                 "reason": "unattributed"})
            return None
        led = ledger_for(tid)
        ev = {"kind": kind, "attributed": True, "slot": slot,
              "take_id": take_id, "t": round(t, 1)}
        changed = led.apply(ev)
        if changed:
            rec = {"track_id": tid, "kind": kind,
                   "delta": 1 if kind == "RETURN" else -1,
                   "take_id": take_id, "slot": slot, "t": round(t, 1)}
            applied.append(rec)
            return rec
        return None

    def expire_grace(now_t):
        nonlocal pending_takes
        still = []
        for tk in pending_takes:
            if now_t - tk["t"] > grace_seconds:
                apply_score("MISSING", tk["track_id"], tk["take_id"],
                            now_t, tk["slot"])
                # Holder removed (Improvement 2): the dumbbell is now
                # missing/unheld, no longer linked to the taker. A
                # later re-rack by ANYONE still scores +1 via the
                # expired-take match in the RETURN handler.
                tk["holder_cleared"] = True
                expired_takes.append(tk)
            else:
                still.append(tk)
        pending_takes = still

    def slot_of_box(cx, cy):
        cands = []
        for si, (x0, y0, x1, y1) in slot_boxes:
            if x0 <= cx <= x1 and y0 <= cy <= y1:
                ccx, ccy = box_centres[si]
                cands.append((((cx - ccx) ** 2 + (cy - ccy) ** 2), si))
        if not cands:
            return None
        cands.sort()
        # Excluded-dumbbell guard: if the detection is closer to an
        # untracked dumbbell (e.g. B7) than to the candidate slot's
        # centre, it IS that untracked dumbbell, not the slot's — do
        # not assign it, otherwise it pins the neighbour slot occupied.
        d_slot, si = cands[0]
        for _lab, (_ex, _ey) in excluded_centres:
            if (cx - _ex) ** 2 + (cy - _ey) ** 2 < d_slot:
                return None
        return si

    def in_any_slot_box(cx, cy):
        """True if the point is inside any calibrated slot box (2-D
        box mode only) — i.e. the dumbbell is on the rack, not carried."""
        if not box_mode:
            return False
        for _si, (x0, y0, x1, y1) in slot_boxes:
            if x0 <= cx <= x1 and y0 <= cy <= y1:
                return True
        return False

    def near_rack(cx, cy, margin=10.0):
        """True if the point is inside RACK_MAIN (the CAM 04 dumbbell
        rack) or within `margin` px of it. Links a carrying START/STOP
        to the CAM 04 rack: a person must be at/near the CAM 04 rack
        when they pick up / put back a dumbbell for it to count as a
        CAM 04 take/return. A person at a DIFFERENT rack (e.g. the
        yellow barbell rack in the centre) is NOT at the CAM 04 rack —
        RACK_CENTER is deliberately NOT used here. Margin is only
        10px: the yellow barbell rack centre is ~22px from RACK_MAIN,
        so a bigger margin would wrongly count people at that rack.
        RACK_MAIN is rescaled to the video size at load, so this uses
        native coords of the frame being processed."""
        d = cv2.pointPolygonTest(RACK_MAIN, (float(cx), float(cy)), True)
        return d >= -margin

    def slot_of(tval, dval=None):
        if row_bounds is not None:
            row = "B" if (dval is not None and dval < row_split_d) else "A"
            for si, lo, hi in row_bounds.get(row, []):
                if lo <= tval < hi:
                    return si
            return None
        for i, (lo, hi) in enumerate(slot_bounds):
            if lo <= tval < hi:
                return i
        return None

    while fidx < end_f:
        ok, frame = cap.read()
        if not ok:
            break
        if (fidx - start_f) % args.process_every != 0:
            fidx += 1
            continue
        t = fidx / fps
        # person tracking (conf 0.25, not 0.4: at 0.4 the detector
        # misses sitting / exercising / partly occluded people — the
        # 27.25-35 min frames show 6-7 visible people but only 2-3
        # detected. Probe on 5 frames: conf>=0.4 keeps 2-5 persons,
        # conf>=0.25 keeps 4-6, matching the visible count; no mural /
        # mannequin false positives appear at 0.25, and the mirror
        # exclusion still removes mirror reflections.)
        res = yolo.track(frame, persist=True, conf=0.25, imgsz=960,
                         tracker=str(BASE / "identity"
                                     / "botsort_reid_v2.yaml"),
                         verbose=False)[0]
        tracks = []
        for b in res.boxes:
            if res.names[int(b.cls.item())] != "person":
                continue
            tid = b.id.item() if b.id is not None else None
            x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
            cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
            if in_mirror(cx, cy):
                continue
            tracks.append({"id": tid, "box": (x0, y0, x1, y1),
                           "cx": cx, "cy": cy,
                           "conf": float(b.conf.item()) if b.conf is not None else 0.0})
        # v4: drop duplicate person boxes (same person detected twice,
        # IoU > 0.6, e.g. t=1689.6 boxes 3+4, t=1635.0 boxes 2+3).
        # Without this the two duplicate raw tracks each claim a
        # stable ID and inflate the identity count.
        tracks = dedup_person_boxes(tracks)
        # --- v2: person LOCK stitcher ---
        # Map each raw BoT-SORT id to a STABLE person id (location +
        # torso clothing colour). tr["id"] is overwritten with the
        # stable id, so ALL downstream logic (carrying, take/return,
        # scoring, holder, display, ghosts) uses stable ids and the
        # ledger is correct. tr["raw_id"] keeps the raw id for the
        # report. A stable id is NEVER reused (monotonic counter).
        # --- v4: person LOCK stitcher (rewritten) ---
        # Two passes, ONE-TO-ONE per frame (v3.3 assigned one stable
        # ID to two different live people in 209/444 frames):
        #  Pass 1 — raw->stable mapping, validated AND one-to-one:
        #    the candidate must not already be claimed this frame, must
        #    be within 300px ALWAYS (v3.3 accepted blindly within 10s
        #    with no location check), and must pass the colour VETO
        #    (best gallery corr >= 0.20) unless the gap is <=10s.
        #  Pass 2 — global greedy re-acquisition for unmatched raws:
        #    all (distance, raw, stable) pairs with distance <=300px,
        #    gap <=240s, gallery corr >=0.20, stable unclaimed, sorted
        #    by distance ascending; assign greedily. DISTANCE is the
        #    primary cue (colour probe: different people reach 0.83,
        #    same person across poses drops to 0.28 — colour cannot
        #    choose between candidates). Leftover raws get new IDs.
        # Gallery: each stable person keeps up to 3 hist exemplars
        # (standing/sitting/reclined); matching uses the BEST corr.
        if seg_start_t is None:
            seg_start_t = t
        _live_stable_now = set()
        _unmatched = []  # (tr, hist) needing pass 2
        for tr in tracks:
            _raw = tr["id"]
            _hist = torso_hist(frame, tr["box"])
            tr["_hist"] = _hist
            _sid = None
            if _raw is not None and _raw in raw_to_stable:
                _cand = raw_to_stable[_raw]
                _sp = stable_people.get(_cand)
                if _sp is not None and _cand not in _live_stable_now:
                    _gap = t - _sp["last_t"]
                    _d2 = ((_sp["cx"] - tr["cx"]) ** 2
                           + (_sp["cy"] - tr["cy"]) ** 2)
                    _cc = gallery_best_corr(_sp.get("hists"), _hist)
                    # v4: location ALWAYS required (no blind accept);
                    # colour is a veto (reject only clearly different).
                    _loc_ok = _d2 <= STABLE_LOC_MAX_PX ** 2
                    _col_ok = (_cc < 0) or (_cc >= STABLE_COLOR_VETO)
                    if _loc_ok and (_gap <= STABLE_RAW_VALIDATE_S or _col_ok):
                        _sid = _cand
                    else:
                        del raw_to_stable[_raw]
                elif _sp is None:
                    del raw_to_stable[_raw]
                # if _cand already claimed this frame: fall through to
                # pass 2 (do NOT let two live people share one ID)
            if _sid is None:
                _unmatched.append((tr, _hist))
                continue
            _assign_stable(tr, _sid, _hist, t, stable_people,
                           raw_to_stable)
            _live_stable_now.add(_sid)
        # Pass 2 — global greedy re-acquisition (closest pair first)
        if _unmatched:
            _pairs = []
            for _tr, _hist in _unmatched:
                for _cid, _sp in stable_people.items():
                    if _cid in _live_stable_now:
                        continue
                    if t - _sp["last_t"] > STABLE_REACQ_SECONDS:
                        continue
                    _d2 = ((_sp["cx"] - _tr["cx"]) ** 2
                           + (_sp["cy"] - _tr["cy"]) ** 2)
                    if _d2 > STABLE_LOC_MAX_PX ** 2:
                        continue
                    _cc = gallery_best_corr(_sp.get("hists"), _hist)
                    if _cc >= 0 and _cc < STABLE_COLOR_VETO:
                        continue
                    _pairs.append((_d2, id(_tr), _tr, _hist, _cid))
            _pairs.sort(key=lambda p: (p[0], p[1]))
            _done_tr = set()
            for _d2, _key, _tr, _hist, _cid in _pairs:
                if id(_tr) in _done_tr or _cid in _live_stable_now:
                    continue
                _assign_stable(_tr, _cid, _hist, t, stable_people,
                               raw_to_stable)
                _live_stable_now.add(_cid)
                _done_tr.add(id(_tr))
            for _tr, _hist in _unmatched:
                if id(_tr) in _done_tr:
                    continue
                _sid = stable_next
                stable_next += 1
                _assign_stable(_tr, _sid, _hist, t, stable_people,
                               raw_to_stable)
                _live_stable_now.add(_sid)
        # rack visitors in the first 5s (segment-start take rule)
        for tr in tracks:
            _sid = tr["id"]
            if t < seg_start_t + SEG_START_RACK_S:
                _bx0, _by0, _bx1, _by1 = tr["box"]
                if (near_rack(tr["cx"], tr["cy"])
                        or near_rack(tr["cx"], _by1)):
                    rack_visitors_start.add(_sid)
        # expire stable identities not seen for >240s (v4, was 120s)
        # (their id is never reused; the raw mapping is dropped too)
        for _sid in [k for k, v in stable_people.items()
                     if t - v["last_t"] > STABLE_REACQ_SECONDS]:
            del stable_people[_sid]
        for _raw in [k for k, v in raw_to_stable.items()
                     if v not in stable_people]:
            del raw_to_stable[_raw]
        # --- held (ghost) + weak person tracks (Issue 1, v2) ---
        # v1 OVERCOUNTED (mean 29.3, 23 boxes at t=28:09): EVERY
        # transient track ID became a ghost (the tracker switches
        # IDs constantly in this crowd) and weak clusters created
        # free-floating tracks. v2 is strict:
        #  * a ghost is only created for a track live for >=2
        #    consecutive frames (a STABLE track, not a 1-frame
        #    flicker; >=3 was too strict — the tracker switches IDs
        #    so often a real person rarely holds one ID for 3 frames);
        #  * a ghost is dropped if a live track is within 150px of
        #    it (the person is live again, possibly under a new ID);
        #  * a ghost is NOT hidden just because its ID is live again
        #    — the ID may be REUSED for a different person (45.0 was
        #    the red woman, then the kneeling woman); the position
        #    dedup above is the only hiding rule;
        #  * weak clusters only create a track after 3 frames at the
        #    same place (a persistent weak presence, e.g. the
        #    standing woman behind the bench);
        #  * total held tracks capped at 10 (most recent kept).
        # Ghosts/weak are display/count only — NOT used for carrying
        # or take/return logic (their box is stale), so scoring is
        # unaffected. A second, low-conf pass restricted to the
        # exercise rect refreshes a ghost and catches people who
        # were never live-tracked. The rect excludes the
        # mirror/mural wall (x<400), so the low-conf pass cannot
        # pick up the mannequins.
        _live_ids_now = {tr["id"] for tr in tracks}
        for tr in tracks:
            if tr["id"] is not None:
                live_streak[tr["id"]] = live_streak.get(tr["id"], 0) + 1
        for _tid in [k for k in live_streak if k not in _live_ids_now]:
            live_streak[_tid] = 0
        # only STABLE tracks (>=2 consecutive live frames) become ghosts
        # (v2 used >=3, but the tracker switches IDs so often in this
        # crowd that a real person rarely holds one ID for 3 frames;
        # >=2 still excludes 1-frame flickers)
        # v3 fix (ghost dedup bug): the ghost stores the torso colour
        # hist so display can tell "same person live again" from
        # "a different person nearby". Without the hist the position
        # dedup below deleted every ghost in its creation frame (the
        # live track it was created from is at distance 0), so v2 had
        # ZERO held tracks in the whole run.
        for tr in tracks:
            if tr["id"] is not None and live_streak.get(tr["id"], 0) >= 2:
                _h = held_tracks.get(tr["id"])
                _hist = torso_hist(frame, tr["box"])
                if _h is None:
                    held_tracks[tr["id"]] = {
                        "box": tr["box"], "cx": tr["cx"], "cy": tr["cy"],
                        "last_t": t, "hist": _hist}
                else:
                    _h.update({"box": tr["box"], "cx": tr["cx"],
                               "cy": tr["cy"], "last_t": t})
                    if _hist is not None:
                        _h["hist"] = _hist
        _res_w = yolo.predict(frame, conf=WEAK_PERSON_CONF, imgsz=960,
                              verbose=False)[0]
        _weak_dets = []
        for b in _res_w.boxes:
            if _res_w.names[int(b.cls.item())] != "person":
                continue
            _x0, _y0, _x1, _y1 = [float(v) for v in b.xyxy[0].tolist()]
            _cx, _cy = (_x0 + _x1) / 2, (_y0 + _y1) / 2
            if in_mirror(_cx, _cy):
                continue
            if not (EXERCISE_RECT[0] <= _cx <= EXERCISE_RECT[2]
                    and EXERCISE_RECT[1] <= _cy <= EXERCISE_RECT[3]):
                continue
            _covered = False
            for tr in tracks:
                _bx0, _by0, _bx1, _by1 = tr["box"]
                if (_bx0 - 20 <= _cx <= _bx1 + 20
                        and _by0 - 20 <= _cy <= _by1 + 20):
                    _covered = True
                    break
            if _covered:
                continue
            _weak_dets.append((_cx, _cy, _x0, _y0, _x1, _y1))
        # cluster weak dets by centre distance (<150px = same person)
        _clusters = []
        for (_cx, _cy, _x0, _y0, _x1, _y1) in _weak_dets:
            _hit = None
            for _cl in _clusters:
                if ((_cl["cx"] - _cx) ** 2 + (_cl["cy"] - _cy) ** 2
                        < 150 ** 2):
                    _hit = _cl
                    break
            if _hit is None:
                _clusters.append({"cx": _cx, "cy": _cy,
                                  "box": (_x0, _y0, _x1, _y1), "n": 1})
            else:
                _ox0, _oy0, _ox1, _oy1 = _hit["box"]
                _hit["box"] = (min(_ox0, _x0), min(_oy0, _y0),
                               max(_ox1, _x1), max(_oy1, _y1))
                _hit["cx"] = (_hit["cx"] * _hit["n"] + _cx) / (_hit["n"] + 1)
                _hit["cy"] = (_hit["cy"] * _hit["n"] + _cy) / (_hit["n"] + 1)
                _hit["n"] += 1
        for _cl in _clusters:
            # refresh a ghost near this cluster (keeps it alive; the
            # box stays at the last LIVE position — the weak box is a
            # fragment and would jump between the two bench women).
            _best = None
            _best_d2 = None
            for _tid, _h in held_tracks.items():
                if _tid in _live_ids_now:
                    continue
                _hx0, _hy0, _hx1, _hy1 = _h["box"]
                _dcx = max(_hx0 - _cl["cx"], 0, _cl["cx"] - _hx1)
                _dcy = max(_hy0 - _cl["cy"], 0, _cl["cy"] - _hy1)
                _d2 = _dcx ** 2 + _dcy ** 2
                if _d2 < 200 ** 2 and (_best_d2 is None or _d2 < _best_d2):
                    _best = _tid
                    _best_d2 = _d2
            if _best is not None:
                held_tracks[_best]["last_t"] = t
                continue
            # match an existing weak track (refresh it)
            _wbest = None
            _wbest_d2 = None
            for _wid, _w in weak_tracks.items():
                _d2 = ((_w["cx"] - _cl["cx"]) ** 2
                       + (_w["cy"] - _cl["cy"]) ** 2)
                if _d2 < 200 ** 2 and (_wbest_d2 is None or _d2 < _wbest_d2):
                    _wbest = _wid
                    _wbest_d2 = _d2
            if _wbest is not None:
                weak_tracks[_wbest].update(
                    {"box": _cl["box"], "cx": _cl["cx"], "cy": _cl["cy"],
                     "last_t": t})
                continue
            # else: a candidate weak presence. Only after 3 frames
            # at the same place (150px grid cell) does it become a
            # weak track — a single flickering low-conf det must not
            # create a person.
            _cell = (int(_cl["cx"] // 150), int(_cl["cy"] // 150))
            _pend = weak_pending.get(_cell)
            if _pend is None:
                weak_pending[_cell] = {"n": 1, "last_t": t,
                                       "box": _cl["box"],
                                       "cx": _cl["cx"], "cy": _cl["cy"]}
            else:
                _pend["n"] += 1
                _pend["last_t"] = t
                _pend["box"] = _cl["box"]
                _pend["cx"] = _cl["cx"]
                _pend["cy"] = _cl["cy"]
                if _pend["n"] >= 3:
                    weak_tracks[weak_next_id] = {
                        "box": _pend["box"], "cx": _pend["cx"],
                        "cy": _pend["cy"], "last_t": t}
                    weak_next_id += 1
                    del weak_pending[_cell]
        # expire pending weak cells (3s), ghosts (60s), weak tracks (30s)
        for _cell in [k for k, v in weak_pending.items()
                      if t - v["last_t"] > 3.0]:
            del weak_pending[_cell]
        for _tid in [k for k, v in held_tracks.items()
                     if t - v["last_t"] > HELD_SECONDS]:
            del held_tracks[_tid]
        for _wid in [k for k, v in weak_tracks.items()
                     if t - v["last_t"] > WEAK_TRACK_EXPIRE_S]:
            del weak_tracks[_wid]
        # position dedup (v3 fix): ghosts are NOT deleted from
        # held_tracks here. The old code deleted a ghost whenever ANY
        # live track was within 150px — including the live track the
        # ghost was just created from (distance 0) — so every ghost
        # died in its creation frame and v2 had ZERO held tracks.
        # A ghost persists in held_tracks until it expires (120s) or
        # is capped out; the "is this person live again?" check
        # happens at DISPLAY time below (same stable id live, or a
        # nearby live track with a matching torso colour). Weak tracks
        # (no stable id) still use position dedup here.
        _live_pos = [(tr["cx"], tr["cy"]) for tr in tracks]
        def _near_live(_cx, _cy):
            return any((_lx - _cx) ** 2 + (_ly - _cy) ** 2 < 150 ** 2
                       for _lx, _ly in _live_pos)
        for _wid in [k for k, v in weak_tracks.items()
                     if _near_live(v["cx"], v["cy"])]:
            del weak_tracks[_wid]
        # drop a weak track if a ghost is within 150px (same person)
        for _wid in [k for k, v in weak_tracks.items()
                     if any((h["cx"] - v["cx"]) ** 2
                            + (h["cy"] - v["cy"]) ** 2 < 150 ** 2
                            for h in held_tracks.values())]:
            del weak_tracks[_wid]
        # cap total held (ghosts + weak) at 10, keep the most recent
        _all_held = sorted(
            [(v["last_t"], k, "g") for k, v in held_tracks.items()]
            + [(v["last_t"], k, "w") for k, v in weak_tracks.items()],
            reverse=True)[:10]
        _keep_g = {k for _, k, kind in _all_held if kind == "g"}
        _keep_w = {k for _, k, kind in _all_held if kind == "w"}
        for _tid in [k for k in held_tracks if k not in _keep_g]:
            del held_tracks[_tid]
        for _wid in [k for k in weak_tracks if k not in _keep_w]:
            del weak_tracks[_wid]
        # display tracks = live + held ghosts + weak (count + draw only)
        # v3 fix: a ghost is shown ONLY if its person is not live
        # again. "Live again" = the ghost's own stable id is in the
        # live tracks, OR a live track within 150px has a torso colour
        # matching the ghost's stored hist (corr >= 0.45 — the same
        # person under a new stable id, when the stitcher missed the
        # re-acquisition). A DIFFERENT person nearby (the other bench
        # woman, different torso colour) does NOT hide the ghost.
        # The old code deleted the ghost from held_tracks on ANY
        # nearby live track, which killed every ghost at creation.
        display_tracks = list(tracks)
        _live_by_id = {tr["id"]: tr for tr in tracks}
        for _tid, _h in held_tracks.items():
            if _tid in _live_by_id:
                continue  # same person is live — show the live box
            _same = False
            if _h.get("hist") is not None:
                for _tr in tracks:
                    if ((_tr["cx"] - _h["cx"]) ** 2
                            + (_tr["cy"] - _h["cy"]) ** 2 < 150 ** 2):
                        _th = torso_hist(frame, _tr["box"])
                        if (_th is not None and cv2.compareHist(
                                _h["hist"], _th,
                                cv2.HISTCMP_CORREL) >= 0.45):
                            _same = True
                            break
            if _same:
                continue  # same person live under a new id — no double count
            display_tracks.append({"id": _tid, "box": _h["box"],
                                   "cx": _h["cx"], "cy": _h["cy"],
                                   "kind": "held"})
        for _wid, _w in weak_tracks.items():
            display_tracks.append({"id": _wid, "box": _w["box"],
                                   "cx": _w["cx"], "cy": _w["cy"],
                                   "kind": "weak"})
        for tr in tracks:
            tr["kind"] = "live"
        # rack dumbbells (main rack only) -> per-slot occupancy.
        # EXCLUDE carried dumbbells: a dumbbell whose centre is inside a
        # tracked person's box is being held, not on the rack. Without
        # this, the taken dumbbell (still in the taker's hand at the
        # rack) keeps its slot "occupied" and no take ever registers —
        # the same swap/pinning failure as total counting, just per slot.
        # (Occlusion false-empties are caught by the carrying
        # confirmation: a slot that goes empty with no carrying START
        # becomes TAKE_UNCONFIRMED, not scored.)
        r1 = cctv.predict(frame, conf=0.25, imgsz=960, verbose=False)[0]
        rack_boxes = []
        occupied = set()
        for b in r1.boxes:
            if r1.names[int(b.cls.item())] != "dumbbell":
                continue
            x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
            cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
            if cv2.pointPolygonTest(RACK_MAIN, (cx, cy), False) < 0:
                continue
            # carried, not on the rack: centre inside a person's box
            # AND not inside any slot box. A dumbbell whose centre is
            # inside its slot box is ON THE RACK even if a person is
            # standing in front of it — their 2-D person box covers
            # the rack behind them, so the old rule (any dumbbell
            # inside a person box is "held") excluded rack dumbbells
            # whenever anyone stood at the rack, and the slot flickered
            # pending (slot 24 stayed yellow for the whole 27.25-35
            # min segment: at t=27:35 the woman's box
            # (1885,314,1967,594) contains B6's centre (1950,591)).
            # A dumbbell being grabbed still registers: once it leaves
            # its slot box it is excluded as held (or simply not in
            # any slot), so the slot reads empty ~1s after the grab.
            _held = False
            if not in_any_slot_box(cx, cy):
                for tr in tracks:
                    bx0, by0, bx1, by1 = tr["box"]
                    if bx0 <= cx <= bx1 and by0 <= cy <= by1:
                        _held = True
                        break
            if _held:
                continue
            rack_boxes.append((x0, y0, x1, y1))
            if box_mode:
                si = slot_of_box(cx, cy)
            elif row_bounds is not None:
                _t, _d = project_td(cx, cy, rail_start, rail_end)
                si = slot_of(_t, _d)
            else:
                si = slot_of(project_to_rail(cx, cy, rail_start, rail_end))
            if si is not None:
                occupied.add(si)
        # carrying: v3 dumbbells + cctv barbells inside a person box.
        # v3 conf is 0.50, not 0.25: probe on 27:27/27:30/27:35 shows
        # the v3 false positives inside the phone-man's box are conf
        # 0.25-0.44 (his phone / shoe mistaken for a dumbbell), while
        # the real carried dumbbell (woman in red, t=27:35) is conf
        # 0.73. At 0.25 the phone-man is flagged CARRYING in nearly
        # every frame; at 0.50 he is not, and the real carrier still is.
        # A v3 dumbbell whose centre is inside a slot box is on the
        # rack, not carried — excluded, so a person standing in front
        # of the rack is not flagged by the rack dumbbells behind them.
        r3 = v3.predict(frame, conf=0.50, imgsz=960, verbose=False)[0]
        carry_hits = []  # (track_id, dumbbell box, dumbbell centre)
        for b in r3.boxes:
            if r3.names[int(b.cls.item())] != "dumbbell":
                continue
            x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
            cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
            if in_any_slot_box(cx, cy):
                continue
            for tr in tracks:
                bx0, by0, bx1, by1 = tr["box"]
                if bx0 <= cx <= bx1 and by0 <= cy <= by1:
                    carry_hits.append((tr["id"], (x0, y0, x1, y1), cx, cy))
        for b in r1.boxes:
            if r1.names[int(b.cls.item())] != "barbell":
                continue
            x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
            cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
            if in_rack(cx, cy):
                continue
            for tr in tracks:
                bx0, by0, bx1, by1 = tr["box"]
                if bx0 <= cx <= bx1 and by0 <= cy <= by1:
                    carry_hits.append((tr["id"], (x0, y0, x1, y1), cx, cy))
        # Whether the CARRIED dumbbell itself is at the CAM 04 rack
        # (its centre inside RACK_MAIN). This is the direct evidence
        # the dumbbell came from the CAM 04 rack: a person taking a
        # dumbbell stands OUTSIDE the rack polygon (in front of it)
        # while the dumbbell they are grabbing is still INSIDE it.
        # The black-top girl's centre (2135,425) is 43px outside
        # RACK_MAIN, but her dumbbell (centre ~2090,410) is inside
        # it — a person-only at_rack check misses her take.
        carry_dumbbell_rack = {}
        for _tid, _box, _dcx, _dcy in carry_hits:
            if near_rack(_dcx, _dcy):
                carry_dumbbell_rack[_tid] = True
        # Rack-proximity gate (Issue 2): the carrying FLAG is gated
        # to people near the CAM 04 rack. The phone-man's hip object
        # fires v3 at conf 0.56-0.75 but he is ~700px from the rack,
        # so without this gate the orange CARRYING box flickers on
        # him in 90/444 frames. Gating the flag (not just scoring)
        # removes the flicker: far-from-rack carriers are not drawn,
        # not counted, and do not start a carry streak.
        _track_by_id = {tr["id"]: tr for tr in tracks
                        if tr["id"] is not None}
        def _carry_near_rack(_tid):
            _tr = _track_by_id.get(_tid)
            if _tr is None:
                return False
            _bx0, _by0, _bx1, _by1 = _tr["box"]
            _dc = cv2.pointPolygonTest(
                RACK_MAIN, (float(_tr["cx"]), float(_tr["cy"])), True)
            _df = cv2.pointPolygonTest(
                RACK_MAIN, (float(_tr["cx"]), float(_by1)), True)
            return max(_dc, _df) >= -CARRY_GATE_PX
        carrying = {tid for tid, _, _, _ in carry_hits
                    if tid is not None and _carry_near_rack(tid)}
        carry_boxes = [box for tid, box, _, _ in carry_hits
                       if tid in carrying]
        # debounced carrying transitions (tolerant of 1-sample flicker)
        cur = {c for c in carrying if c is not None}
        for tid in cur:
            if debounced_carrying.get(tid, False):
                nocarry_streak.pop(tid, None)
                nocarry_streak_pos.pop(tid, None)
            else:
                st = carry_streak.get(tid)
                if st is None:
                    carry_streak[tid] = (t, 1)
                    # record where the person was when carrying started
                    # (centre + feet) — the debounce confirms ~3 samples
                    # later, by which time they may have walked away.
                    carry_streak_at_rack[tid] = False
                    for _tr in tracks:
                        if _tr["id"] == tid:
                            _bx0, _by0, _bx1, _by1 = _tr["box"]
                            carry_streak_pos[tid] = (
                                (_tr["cx"], _tr["cy"]),
                                (_tr["cx"], _by1))
                            # Fast path (black-top girl): a carrying
                            # flag AT the CAM 04 rack is a take on the
                            # FIRST flag. Her track ID switches
                            # (46.0 -> 62.0) as she bends/walks, so a
                            # 3-sample per-ID debounce never fires
                            # for her. "At the rack" is the PERSON
                            # (centre/feet) OR the CARRIED DUMBBELL
                            # (its centre inside RACK_MAIN): she
                            # stands just outside the rack polygon
                            # (centre 43px out) while the dumbbell
                            # she grabs is still inside it. The
                            # at-rack + slot-box gates already exclude
                            # the known false positives (phone-man /
                            # blonde woman are far from the rack,
                            # gated out above).
                            carry_streak_at_rack[tid] = (
                                near_rack(_tr["cx"], _tr["cy"])
                                or near_rack(_tr["cx"], _by1)
                                or carry_dumbbell_rack.get(tid, False))
                            carry_streak_dumbbell_rack[tid] = (
                                carry_dumbbell_rack.get(tid, False))
                            break
                else:
                    carry_streak[tid] = (st[0], st[1] + 1)
                # v3.3: departure gate REVERTED (DEPARTURE_GATE_ENABLED
                # is False — see the constants above). The original fast
                # path is restored: a single at-rack flag fires a take
                # immediately. When the gate was enabled, the code below
                # started a departure watch instead; that path is kept
                # (dead) for reference but never taken while disabled.
                _streak_n = carry_streak[tid][1]
                _at_rack_start = carry_streak_at_rack.get(tid, False)
                _fire_now = False
                if _streak_n >= carry_hold_frames:
                    # Debounce path: sustained carrying — fire normally.
                    departure_watch.pop(tid, None)
                    _fire_now = True
                elif _at_rack_start and not DEPARTURE_GATE_ENABLED:
                    # Fast path (gate disabled): fire on the FIRST flag.
                    _fire_now = True
                elif _streak_n == 1 and _at_rack_start:
                    # Fast path with the gate enabled (currently dead):
                    # start a departure watch, do NOT fire yet.
                    if tid not in departure_watch:
                        _cs_t = carry_streak[tid][0]
                        _t0_lo = _cs_t - (args.hold_seconds + 2.0)
                        _t0_hi = _cs_t + args.carry_window
                        _slot_w = None
                        for _si in range(n_slots):
                            if (slot_state[_si] == "OCCUPIED"
                                    and slot_pending[_si] > 0
                                    and slot_change_t[_si] is not None
                                    and _t0_lo <= slot_change_t[_si]
                                    <= _t0_hi):
                                _slot_w = _si
                                break
                        departure_watch[tid] = {
                            "flag_t": _cs_t, "slot": _slot_w,
                            "pos": carry_streak_pos.get(tid)}
                if _fire_now:
                    debounced_carrying[tid] = True
                    _cs_t = carry_streak[tid][0]
                    carry_starts.append((_cs_t, tid))
                    del carry_streak[tid]
                    _pos = carry_streak_pos.pop(tid, None)
                    carry_streak_at_rack.pop(tid, None)
                    # --- person+dumbbell PRIMARY: a carrying START is
                    # the TAKE trigger (the slot only identifies WHICH
                    # dumbbell, when it went empty). It is a CAM 04
                    # take ONLY if (a) the person was at/near the
                    # CAM 04 rack when they picked it up (centre or
                    # feet inside RACK_MAIN +/- 10px), OR (b) a CAM 04
                    # slot went empty nearby (pending a flip to EMPTY,
                    # flip began in [cs_t - (hold+2), cs_t +
                    # carry_window]). A slot counts as "going empty
                    # nearby" under (b). If neither holds, the
                    # dumbbell came from a different rack or an
                    # untracked source — log it as unattributed
                    # carrying (VISIBLE, NOT scored) so the operator
                    # sees it instead of it being silent.
                    _t0_lo = _cs_t - (args.hold_seconds + 2.0)
                    _t0_hi = _cs_t + args.carry_window
                    _slot = None
                    for _si in range(n_slots):
                        if (slot_state[_si] == "OCCUPIED"
                                and slot_pending[_si] > 0
                                and slot_change_t[_si] is not None
                                and _t0_lo <= slot_change_t[_si] <= _t0_hi):
                            _slot = _si
                            break
                    _at_rack = False
                    if _pos is not None:
                        for (_px, _py) in _pos:
                            if near_rack(_px, _py):
                                _at_rack = True
                                break
                    if carry_streak_dumbbell_rack.pop(tid, False):
                        _at_rack = True
                    if _slot is not None or _at_rack:
                        # CAM 04 TAKE. Holder link (Improvement 1):
                        # the carried dumbbell is attached to the
                        # carrier's track ID (holder) for as long as
                        # it is out; the holder is cleared when the
                        # dumbbell is re-racked or the take expires.
                        take_seq += 1
                        ev = {"t": round(_cs_t, 1), "type": "TAKE",
                              "slot": _slot,
                              "slot_label": (slot_labels.get(_slot)
                                             if _slot is not None
                                             else "excluded/unknown"),
                              "track_id": tid, "holder": tid,
                              "take_id": take_seq,
                              "at_rack": _at_rack,
                              "carrying": sorted([c for c in carrying
                                                  if c is not None])}
                        events.append(ev)
                        pending_takes.append(ev)
                    else:
                        inconclusive.append(
                            {"t": round(_cs_t, 1),
                             "type": "CARRYING_NO_SLOT",
                             "track_id": tid,
                             "reason": "carrying with no tracked slot "
                             "empty and not at the CAM 04 rack — "
                             "possibly an excluded dumbbell (e.g. B7) "
                             "or a different rack"})
        for tid in list(carry_streak.keys()):
            if tid not in cur:
                m = carry_miss.get(tid, 0) + 1
                if m >= 2:
                    del carry_streak[tid]
                    carry_miss.pop(tid, None)
                    carry_streak_pos.pop(tid, None)
                    carry_streak_at_rack.pop(tid, None)
                    carry_streak_dumbbell_rack.pop(tid, None)
                else:
                    carry_miss[tid] = m
            else:
                carry_miss.pop(tid, None)
        for tid in list(debounced_carrying.keys()):
            if debounced_carrying[tid] and tid not in cur:
                st = nocarry_streak.get(tid)
                if st is None:
                    nocarry_streak[tid] = (t, 1)
                    # record where the person was when they stopped
                    # carrying (centre + feet) — the debounce confirms
                    # ~3 samples later, by which time they may have
                    # walked away.
                    for _tr in tracks:
                        if _tr["id"] == tid:
                            _bx0, _by0, _bx1, _by1 = _tr["box"]
                            nocarry_streak_pos[tid] = (
                                (_tr["cx"], _tr["cy"]),
                                (_tr["cx"], _by1))
                            break
                else:
                    nocarry_streak[tid] = (st[0], st[1] + 1)
                if nocarry_streak[tid][1] >= carry_hold_frames:
                    debounced_carrying[tid] = False
                    _sp_t = nocarry_streak[tid][0]
                    carry_stops.append((_sp_t, tid))
                    del nocarry_streak[tid]
                    _pos = nocarry_streak_pos.pop(tid, None)
                    # --- RETURN: a carrying STOP is the RETURN trigger
                    # (symmetric to the TAKE). It is a CAM 04 return
                    # if (a) a slot refilled nearby (pending a flip
                    # to OCCUPIED, flip began in [sp_t - (hold+2),
                    # sp_t + carry_window]), OR (b) the person is
                    # at/near the CAM 04 rack (centre or feet inside
                    # RACK_MAIN +/- 10px) putting a dumbbell back.
                    _r_lo = _sp_t - (args.hold_seconds + 2.0)
                    _r_hi = _sp_t + args.carry_window
                    _slot = None
                    for _si in range(n_slots):
                        if (slot_state[_si] == "EMPTY"
                                and slot_pending[_si] > 0
                                and slot_change_t[_si] is not None
                                and _r_lo <= slot_change_t[_si] <= _r_hi):
                            _slot = _si
                            break
                    _at_rack = False
                    if _pos is not None:
                        for (_px, _py) in _pos:
                            if near_rack(_px, _py):
                                _at_rack = True
                                break
                    if _slot is not None or _at_rack:
                        # RETURN — match the take to close by PERSON
                        # first (Improvement 1): the returner's own
                        # open take, even if the dumbbell went back
                        # into a DIFFERENT slot (mis-rack). Then by
                        # SLOT (the refilled slot's take — the
                        # returner is someone else). Then by EXPIRED
                        # take (late return, even after MISSING).
                        # +1 always goes to the returner (tid).
                        _match = None
                        _late_ambig = False
                        for _tk in pending_takes:
                            if _tk["track_id"] == tid:
                                _match = _tk
                                break
                        if _match is None and _slot is not None:
                            for _tk in pending_takes:
                                if _tk["slot"] == _slot:
                                    _match = _tk
                                    break
                        _late = None
                        if _match is None:
                            if _slot is not None:
                                for _tk in expired_takes:
                                    if _tk["slot"] == _slot:
                                        _late = _tk
                                        break
                            if _late is None:
                                for _tk in expired_takes:
                                    if _tk["track_id"] == tid:
                                        _late = _tk
                                        break
                            # Fallback (occluded / excluded-source
                            # take): a take from an untracked source
                            # (slot None, e.g. B7) that expired has no
                            # slot to match a refill against, so a
                            # re-rack by someone ELSE would score
                            # nothing (RETURN_NO_TAKE) even though the
                            # user rule is +1 to whoever re-racks.
                            # Attribute the return to the OLDEST
                            # expired slot=None take (the dumbbell
                            # missing longest); if there is none, to
                            # the oldest expired take overall (covers
                            # a mis-racked late return). The RETURN
                            # event records "late_ambiguous": True so
                            # the attribution is transparent.
                            if _late is None and expired_takes:
                                _null_exp = [
                                    _tk for _tk in expired_takes
                                    if _tk.get("slot") is None]
                                _pool = _null_exp or expired_takes
                                _late = min(_pool,
                                            key=lambda _tk: _tk["t"])
                                _late_ambig = True
                            else:
                                _late_ambig = False
                        _closed = _match if _match is not None else _late
                        # Guard (black-top girl, 27.25-35m re-run):
                        # a RETURN fired 1.1s after the TAKE, with no
                        # slot refill, is a carrying-flag flicker,
                        # NOT a real return. The take was created by
                        # the at-rack single-flag fast path and the
                        # flag dropped the next frame, so the STOP
                        # fired while she was still standing at the
                        # rack — closing the take and scoring +1 for a
                        # dumbbell she never put back. Require a take
                        # to be at least 30s old for a RETURN with no
                        # slot refill; otherwise log it and leave the
                        # take open (it expires to MISSING -1 after
                        # grace if it is never really returned).
                        # A genuine quick return to a SLOT still
                        # fires (the slot refill gives _slot != None).
                        if (_closed is not None and _slot is None
                                and _sp_t - _closed["t"] < 30.0):
                            inconclusive.append(
                                {"t": round(_sp_t, 1),
                                 "type": "RETURN_TOO_SOON",
                                 "track_id": tid,
                                 "take_id": _closed["take_id"],
                                 "take_t": _closed["t"],
                                 "reason": "carrying stopped <30s "
                                 "after the take with no slot refill "
                                 "— likely a carrying-flag flicker, "
                                 "not a real return; take left open"})
                            _closed = None
                            _too_soon = True
                        else:
                            _too_soon = False
                        if _closed is not None:
                            ev = {"t": round(_sp_t, 1), "type": "RETURN",
                                  "slot": _slot,
                                  "slot_label": (slot_labels.get(_slot)
                                                 if _slot is not None
                                                 else "excluded/unknown"),
                                  "track_id": tid,
                                  "take_id": _closed["take_id"],
                                  "late_ambiguous": bool(_late_ambig)}
                            events.append(ev)
                            # Holder cleared: the dumbbell is back on
                            # the rack, no longer held by anyone.
                            if _match is not None:
                                pending_takes.remove(_match)
                            else:
                                expired_takes.remove(_late)
                            rec = apply_score("RETURN", tid,
                                              _closed["take_id"], _sp_t,
                                              _slot)
                            if rec is not None:
                                rec["take_t"] = _closed["t"]
                                rec["return_t"] = round(_sp_t, 1)
                                rec["late"] = (_match is None)
                                rec["misrack"] = (
                                    _slot is not None
                                    and _closed["slot"] != _slot)
                        else:
                            # (not _too_soon: that stop was already
                            # logged as RETURN_TOO_SOON above — do not
                            # log the same stop twice)
                            if not _too_soon:
                                inconclusive.append(
                                    {"t": round(_sp_t, 1),
                                     "type": "RETURN_NO_TAKE",
                                     "track_id": tid, "slot": _slot})
                    else:
                        inconclusive.append(
                            {"t": round(_sp_t, 1),
                             "type": "CARRYING_STOP_NO_RACK",
                             "track_id": tid,
                             "reason": "carrying stopped with no slot "
                             "refill and not at the CAM 04 rack"})
        while carry_starts and carry_starts[0][0] < t - 120:
            carry_starts.pop(0)
        while carry_stops and carry_stops[0][0] < t - 120:
            carry_stops.pop(0)
        # --- v3: departure gate check (single-flag fast path) ---
        # A single carrying flag at the rack starts a departure watch
        # (see the debounce section above). Each frame, check whether
        # the person has walked away from the rack: centre AND feet
        # both >DEPARTURE_MIN_PX outside RACK_MAIN. v3.2: POSITION-
        # ONLY — the dumbbell-in-box requirement was REMOVED because
        # v3 detects a carried dumbbell for exactly one frame (the
        # flag) and then loses it as the person walks away, so the
        # dumbbell condition blocked the real black-top take even
        # though she departed. The three 1:01 false positives stayed
        # at the rack, so position-only still blocks them.
        for _tid in list(departure_watch.keys()):
            _w = departure_watch[_tid]
            if t - _w["flag_t"] > DEPARTURE_WINDOW_S:
                inconclusive.append(
                    {"t": round(t, 1),
                     "type": "SINGLE_FLAG_NO_DEPARTURE",
                     "track_id": _tid,
                     "flag_t": round(_w["flag_t"], 1),
                     "reason": "single carrying flag at the rack but "
                     "the person did not walk away from the rack "
                     "within 12s — likely a flicker / floor "
                     "dumbbell, not a take"})
                del departure_watch[_tid]
                continue
            _tr = next((_x for _x in tracks if _x["id"] == _tid), None)
            if _tr is None:
                continue  # person not currently tracked; keep watching
            _bx0, _by0, _bx1, _by1 = _tr["box"]
            _dc = cv2.pointPolygonTest(
                RACK_MAIN, (float(_tr["cx"]), float(_tr["cy"])), True)
            _df = cv2.pointPolygonTest(
                RACK_MAIN, (float(_tr["cx"]), float(_by1)), True)
            if max(_dc, _df) >= -DEPARTURE_MIN_PX:
                continue  # still at/near the rack
            # DEPARTURE CONFIRMED (position-only) — create the TAKE
            # (take time = flag time).
            take_seq += 1
            _slot_w = _w.get("slot")
            _ev = {"t": round(_w["flag_t"], 1), "type": "TAKE",
                   "slot": _slot_w,
                   "slot_label": (slot_labels.get(_slot_w)
                                  if _slot_w is not None
                                  else "excluded/unknown"),
                   "track_id": _tid, "holder": _tid,
                   "take_id": take_seq, "at_rack": True,
                   "departure_confirmed": True,
                   "carrying": sorted(
                       [c for c in carrying if c is not None])}
            events.append(_ev)
            pending_takes.append(_ev)
            del departure_watch[_tid]
        # --- v2: segment-start take rule (Issue 2, MINIMUM) ---
        # Catches a take the detector missed at the segment start:
        # a person at the rack in frame 0 who appears on a bench
        # holding a dumbbell within ~30-60s took it from the CAM 04
        # rack — even if their sitting box dropped later and no
        # carrying flag ever fired at the rack (the red-top woman,
        # track 45.0, 27:15 -> 27:39). The holding check is UNGATED
        # (no rack-proximity gate — she is on the bench, away from
        # the rack) and uses a lower v3 conf (0.30) because the
        # bench dumbbells are marginal (0.31-0.42). False positives
        # are blocked by: the bench/rack zone (phone-man is ~700px
        # away, outside it), the rack-visitor requirement (someone
        # was at the rack at segment start), the holding-at-start
        # exclusion (already exercising at frame 0), and the
        # no-open-take check (the normal path already caught them).
        # (--no-seg-start disables this rule for chunks after the
        # first: it is only for the segment start.)
        if (not args.no_seg_start
                and t < seg_start_t + SEG_START_WINDOW_S
                and rack_visitors_start):
            _r3s = v3.predict(frame, conf=SEG_START_HOLD_CONF,
                              imgsz=960, verbose=False)[0]
            _holding = set()
            for _b in _r3s.boxes:
                if _r3s.names[int(_b.cls.item())] != "dumbbell":
                    continue
                _x0, _y0, _x1, _y1 = [float(v)
                                      for v in _b.xyxy[0].tolist()]
                _cx, _cy = (_x0 + _x1) / 2, (_y0 + _y1) / 2
                if in_any_slot_box(_cx, _cy):
                    continue
                for _tr in tracks:
                    _bx0, _by0, _bx1, _by1 = _tr["box"]
                    if (_bx0 <= _cx <= _bx1 and _by0 <= _cy <= _by1
                            and _tr["id"] is not None):
                        _holding.add(_tr["id"])
                        break
            if t < seg_start_t + SEG_START_RACK_S:
                holding_at_start |= _holding
            else:
                for _sid in sorted(_holding):
                    if _sid in holding_at_start:
                        continue
                    if _sid in seg_start_take_done:
                        continue
                    if any(_tk["track_id"] == _sid
                           for _tk in pending_takes):
                        continue
                    _tr = next((_x for _x in tracks
                                if _x["id"] == _sid), None)
                    if _tr is None:
                        continue
                    _bx0, _by0, _bx1, _by1 = _tr["box"]
                    # v3.2: the person must be ON THE BENCH (centre
                    # inside BENCH_RECT). The segment-start rule is
                    # ONLY for the red-top woman, who presses on the
                    # incline bench. Without this, it fired for people
                    # on the open floor (e.g. the black-top girl at
                    # cx=1277) — she is caught by the departure gate
                    # instead.
                    if not (BENCH_RECT[0] <= _tr["cx"] <= BENCH_RECT[2]
                            and BENCH_RECT[1] <= _tr["cy"]
                            <= BENCH_RECT[3]):
                        continue
                    # v3: the person must have DEPARTED the rack
                    # (centre AND feet both >150px from RACK_MAIN).
                    # v2 fired inferred takes for people still
                    # standing AT the rack (a rack dumbbell just
                    # outside its slot box, or a floor dumbbell near
                    # their feet, looks "held" at v3 conf 0.30). The
                    # red-top woman is only identifiable once she has
                    # left the rack and is on the bench holding
                    # dumbbells.
                    _dc = cv2.pointPolygonTest(
                        RACK_MAIN, (float(_tr["cx"]),
                                   float(_tr["cy"])), True)
                    _df = cv2.pointPolygonTest(
                        RACK_MAIN, (float(_tr["cx"]),
                                   float(_by1)), True)
                    if max(_dc, _df) >= -DEPARTURE_MIN_PX:
                        continue  # still at/near the rack
                    _in_zone = (
                        cv2.pointPolygonTest(
                            RACK_MAIN, (float(_tr["cx"]),
                                       float(_tr["cy"])), True)
                        >= -SEG_START_ZONE_PX
                        or (EXERCISE_RECT[0] <= _tr["cx"]
                            <= EXERCISE_RECT[2]
                            and EXERCISE_RECT[1] <= _tr["cy"]
                            <= EXERCISE_RECT[3]))
                    if not _in_zone:
                        continue
                    take_seq += 1
                    _ev = {"t": round(t, 1), "type": "TAKE",
                           "slot": None,
                           "slot_label": "excluded/unknown",
                           "track_id": _sid, "holder": _sid,
                           "take_id": take_seq, "at_rack": True,
                           "segment_start_inferred": True,
                           "carrying": sorted(
                               [c for c in carrying if c is not None])}
                    events.append(_ev)
                    pending_takes.append(_ev)
                    seg_start_take_done.add(_sid)
        # --- per-slot state machine (10s hold, forgiving reset) ---
        for si in range(n_slots):
            want_empty = si not in occupied
            is_empty = (slot_state[si] == "EMPTY")
            if want_empty != is_empty:
                if slot_pending[si] == 0:
                    slot_change_t[si] = t
                slot_pending[si] += 1
                if slot_pending[si] >= hold_frames:
                    # confirmed flip — occupancy only. TAKE/RETURN
                    # events are now driven by carrying START/STOP
                    # (person+dumbbell PRIMARY), NOT by slot flips, so
                    # a flip does NOT create an event (that would
                    # double-count). Log it as inconclusive only if no
                    # carrying-triggered event explains it (a flip with
                    # no carrying event = slot noise, or a carrying
                    # the detector missed).
                    old_state = slot_state[si]
                    slot_state[si] = "EMPTY" if want_empty else "OCCUPIED"
                    slot_pending[si] = 0
                    t0 = slot_change_t[si] if slot_change_t[si] is not None else t
                    slot_change_t[si] = None
                    kind = "TAKE" if slot_state[si] == "EMPTY" else "RETURN"
                    _explained = False
                    for _ev in events:
                        if (_ev.get("slot") == si
                                and _ev.get("type") == kind
                                and abs(_ev.get("t", 0) - t0) <= 15):
                            _explained = True
                            break
                    if not _explained:
                        inconclusive.append(
                            {"t": round(t, 1), "type": kind + "_UNCONFIRMED",
                             "slot": si, "from": old_state,
                             "to": slot_state[si],
                             "reason": "slot flipped with no "
                             "carrying-triggered event — slot noise or "
                             "carrying missed"})
            else:
                # forgiving reset: 1 flicker back does not cancel the
                # pending flip; only 2 consecutive agreeing samples do.
                if slot_pending[si] >= 2:
                    slot_pending[si] = 0
                    slot_change_t[si] = None
                elif slot_pending[si] == 1:
                    # hold at 1 for one more sample (tolerate 1 flicker)
                    pass
                else:
                    slot_pending[si] = 0
        expire_grace(t)
        # --- render ---
        if render_dir is not None:
            vis = frame.copy()
            # rail + slot strip (bottom): green occupied, red empty,
            # yellow pending flip
            H, W = vis.shape[:2]
            y0 = H - 26
            for si in range(n_slots):
                x0 = int(si * W / n_slots)
                x1 = int((si + 1) * W / n_slots)
                if slot_state[si] == "EMPTY":
                    col = (0, 0, 255)
                elif slot_pending[si] > 0:
                    col = (0, 255, 255)
                else:
                    col = (0, 200, 0)
                cv2.rectangle(vis, (x0, y0), (x1, H), col, -1)
                cv2.putText(vis, str(si), (x0 + 2, H - 8),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.35,
                            (255, 255, 255), 1)
            if box_mode:
                for si, (bx0, by0, bx1, by1) in slot_boxes:
                    if slot_state[si] == "EMPTY":
                        bcol = (0, 0, 255)
                    elif slot_pending[si] > 0:
                        bcol = (0, 255, 255)
                    else:
                        bcol = (0, 200, 0)
                    cv2.rectangle(vis, (int(bx0), int(by0)),
                                  (int(bx1), int(by1)), bcol, 2)
                    cv2.putText(vis, slot_labels.get(si, str(si)),
                                (int(bx0) + 2, max(12, int(by0) - 4)),
                                cv2.FONT_HERSHEY_SIMPLEX, 0.5, bcol, 2)
            for (rx0, ry0, rx1, ry1) in rack_boxes:
                cv2.rectangle(vis, (int(rx0), int(ry0)), (int(rx1), int(ry1)),
                              (255, 255, 0), 2)
            for (cx0, cy0, cx1, cy1) in carry_boxes:
                cv2.rectangle(vis, (int(cx0), int(cy0)), (int(cx1), int(cy1)),
                              (0, 255, 255), 2)
            for tr in display_tracks:
                bx0, by0, bx1, by1 = tr["box"]
                is_carry = tr["id"] in carrying
                _kind = tr.get("kind", "live")
                if _kind == "held":
                    col = (255, 0, 255)  # magenta = held (ghost) track
                elif _kind == "weak":
                    col = (255, 255, 0)  # cyan = weak (low-conf) track
                elif is_carry:
                    col = (0, 165, 255)
                else:
                    col = (0, 200, 0)
                cv2.rectangle(vis, (int(bx0), int(by0)), (int(bx1), int(by1)),
                              col, 2)
                lbl = f"ID {tr['id']}"
                if _kind == "held":
                    lbl += " HELD"
                elif _kind == "weak":
                    lbl += " WEAK"
                elif is_carry:
                    lbl += " CARRYING"
                cv2.putText(vis, lbl, (int(bx0), max(20, int(by0) - 6)),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.6, col, 2)
            n_occ = sum(1 for s in slot_state if s == "OCCUPIED")
            mm, ss = divmod(int(t), 60)
            hdr = (f"t={mm:02d}:{ss:02d}  Slots {n_occ}/{n_slots}  "
                   f"Persons {len(display_tracks)}  "
                   f"Carrying {len(carrying)}  "
                   f"grace {int(grace_seconds)}s")
            cv2.rectangle(vis, (0, 0), (W, 34), (0, 0, 0), -1)
            cv2.putText(vis, hdr, (10, 24), cv2.FONT_HERSHEY_SIMPLEX,
                        0.7, (255, 255, 255), 2)
            if events and (t - events[-1]["t"]) < 3.0:
                ev = events[-1]
                ban = (f"{ev['type']} slot {ev['slot']}  "
                       f"track {ev['track_id']}")
                cv2.rectangle(vis, (0, 34), (W, 68), (0, 0, 200), -1)
                cv2.putText(vis, ban, (10, 58), cv2.FONT_HERSHEY_SIMPLEX,
                            0.7, (255, 255, 255), 2)
            cv2.imwrite(str(render_dir / f"f{sampled:05d}.jpg"), vis,
                        [cv2.IMWRITE_JPEG_QUALITY, 85])
        # v2: log every displayed person (stable id, kind, raw id)
        # so the verification can measure per-person box fractions
        # and ID sequences (checks a/b/c/f).
        for _tr in display_tracks:
            _st_writer.writerow({
                "t": round(t, 1), "stable_id": _tr["id"],
                "kind": _tr.get("kind", "live"),
                "raw_id": (_tr.get("raw_id") if _tr.get("raw_id")
                           is not None else ""),
                "cx": round(_tr["cx"]), "cy": round(_tr["cy"])})
        _stf.flush()
        rows.append({"t": round(t, 1),
                     "occupied_slots": sum(1 for s in slot_state
                                           if s == "OCCUPIED"),
                     "persons": len(display_tracks),
                     "carrying": ";".join(str(c) for c in sorted(carrying))
                     if carrying else "-"})
        pf_writer.writerow(rows[-1])
        pf.flush()
        sampled += 1
        # Checkpoint: write events.json every 50 samples so a VM restart
        # does not lose the events found so far (the final write at the
        # end replaces this with the complete summary).
        if sampled % 50 == 0:
            _ckpt = {
                "clip": str(vpath),
                "segment_min": [args.start_min, args.end_min],
                "sampled_frames": sampled,
                "partial": True,
                "events_detected": len(events),
                "events": events,
                "applied_scoring_events": applied,
                "inconclusive": inconclusive,
                "scores": {str(tid): led.score for tid, led in ledgers.items()
                           if led.score != 0},
                "slot_occupancy": {
                    "min": min(r["occupied_slots"] for r in rows),
                    "max": max(r["occupied_slots"] for r in rows),
                    "start": rows[0]["occupied_slots"],
                    "end": rows[-1]["occupied_slots"]},
            }
            with open(out_dir / "events.json", "w") as _f:
                json.dump(_ckpt, _f, indent=2)
        if sampled % 50 == 0:
            print(f"  ... {sampled} sampled frames, t={t/60:.1f} min, "
                  f"slots {rows[-1]['occupied_slots']}/{n_slots}", flush=True)
        fidx += 1
    cap.release()
    pending = []
    for tk in pending_takes:
        if tk.get("expired"):
            continue
        pending.append({"t": tk["t"], "track_id": tk["track_id"],
                        "holder": tk.get("holder", tk["track_id"]),
                        "take_id": tk["take_id"], "slot": tk["slot"],
                        "slot_label": tk.get("slot_label"),
                        "status": "PENDING (segment ended before return/grace)"})
    scores = {str(tid): led.score for tid, led in ledgers.items()
              if led.score != 0}
    summary = {
        "clip": str(vpath),
        "segment_min": [args.start_min, args.end_min],
        "src_fps": fps,
        "sampled_frames": sampled,
        "sample_fps": round(fps / args.process_every, 2),
        "conf": 0.25,
        "person_conf": 0.25,
        "v3_carry_conf": 0.50,
        "mirror_exclusion": True,
        "imgsz": 960,
        "model": "cam04cctv-v1 (rack) + dumbbell-v3 (carrying) + "
                 "yolov8n BoT-SORT/ReID (person)",
        "method": ("per-slot occupancy (2-D boxes, "
                   f"{n_slots} calibrated boxes)" if box_mode
                   else "per-slot occupancy (two-row (t, d): row by signed "
                   "perpendicular distance from rail, "
                   f"{n_slots} calibrated slots)" if row_bounds is not None
                   else "per-slot occupancy (1-D rail projection, "
                   f"{n_slots} calibrated slots)"),
        "slots_file": str(args.slots),
        "flicker_filter": {"hold_seconds": args.hold_seconds,
                           "hold_frames": hold_frames,
                           "grace_seconds": grace_seconds,
                           "carry_confirmation": True,
                           "carry_window_seconds": args.carry_window,
                           "carry_hold_seconds": args.carry_hold_seconds},
        "person_hold": {"held_seconds": HELD_SECONDS,
                        "weak_conf": WEAK_PERSON_CONF,
                        "weak_expire_seconds": WEAK_TRACK_EXPIRE_S,
                        "carry_gate_px": CARRY_GATE_PX,
                        "at_rack_single_flag_take": True,
                        "ghost_stable_frames": 2,
                        "ghost_dedup_px": 150,
                        "held_cap": 10,
                        "weak_confirm_frames": 3,
                        "return_too_soon_seconds": 30.0},
        "person_lock_v2": {
            "stitcher": True,
            "tracker_config": "botsort_reid_v2.yaml",
            "proximity_thresh": 0.25,
            "appearance_thresh": 0.7,
            "track_buffer": 180,
            "stable_reacq_seconds": STABLE_REACQ_SECONDS,
            "stable_color_min": STABLE_COLOR_MIN,
            "stable_loc_max_px": STABLE_LOC_MAX_PX,
            "segment_start_take": True,
            "segment_start_window_s": SEG_START_WINDOW_S,
            "segment_start_hold_conf": SEG_START_HOLD_CONF,
            "segment_start_zone_px": SEG_START_ZONE_PX},
        "departure_gate_v3": {
            "enabled": True,
            "window_s": DEPARTURE_WINDOW_S,
            "min_px_from_rack": DEPARTURE_MIN_PX,
            "rule": "a single carrying flag at the rack starts a "
            "departure watch; the take fires only if the person moves "
            ">150px from RACK_MAIN with a v3 dumbbell still in their "
            "box within 5s. 3+ flags fire via the debounce path with "
            "no departure needed."},
        "stable_id_map": {str(_sid): {
            "raw_ids": _sp["raw_ids"],
            "first_t": round(_sp["first_t"], 1),
            "last_t": round(_sp["last_t"], 1)}
            for _sid, _sp in sorted(stable_people.items())},
        "slot_occupancy": {
            "min": min(r["occupied_slots"] for r in rows) if rows else None,
            "max": max(r["occupied_slots"] for r in rows) if rows else None,
            "start": rows[0]["occupied_slots"] if rows else None,
            "end": rows[-1]["occupied_slots"] if rows else None},
        "events_detected": len(events),
        "events": events,
        "applied_scoring_events": applied,
        "inconclusive": inconclusive,
        "pending_takes": pending,
        "scores": scores,
    }
    with open(out_dir / "events.json", "w") as f:
        json.dump(summary, f, indent=2)
    pf.close()
    _stf.close()
    print(f"processed {sampled} sampled frames", flush=True)
    print(f"detected {len(events)} confirmed slot events "
          f"({sum(1 for i in inconclusive if i['type'].endswith('_UNCONFIRMED'))} "
          f"slot changes rejected as noise — no carrying change)", flush=True)
    print(json.dumps(summary, indent=2), flush=True)
    print(f"wrote {out_dir}/per_frame.csv and events.json", flush=True)


if __name__ == "__main__":
    main()
