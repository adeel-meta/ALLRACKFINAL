"""Unit test for the B7-exclusion fix in slot_of_box.

Replicates the fixed slot_of_box from analyze_slots_2dbox.py and
checks it against the real detections probed at t=1650 (27:30):
  - B6 dumbbell: centre (1950,591), conf 0.70 -> must assign slot 24
  - B7 dumbbell: centre (1950,585), conf 0.27 -> must assign NOTHING
    (it is the untracked B7 dumbbell, not B6's)
Simulated "B6 taken": only the B7 detection present -> slot 24 must
receive NO detection (i.e. it reads empty, so a real B6 take would
now produce a TAKE event instead of staying pending forever).
"""
import json
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
SLOTS = json.loads((BASE / "slots-cam04-20261124-2dbox.json").read_text())

slot_boxes = [(s["slot"], [float(v) for v in s["box"]]) for s in SLOTS["slots"]]
box_centres = {s["slot"]: (float(s["centre"][0]), float(s["centre"][1]))
               for s in SLOTS["slots"]}
excluded_centres = []
for e in SLOTS.get("excluded", []):
    c = e.get("centre_t60") or e.get("centre_med") or e.get("centre")
    if c:
        excluded_centres.append((e.get("label", "?"),
                                 (float(c[0]), float(c[1]))))


def slot_of_box(cx, cy):
    cands = []
    for si, (x0, y0, x1, y1) in slot_boxes:
        if x0 <= cx <= x1 and y0 <= cy <= y1:
            ccx, ccy = box_centres[si]
            cands.append((((cx - ccx) ** 2 + (cy - ccy) ** 2), si))
    if not cands:
        return None
    cands.sort()
    d_slot, si = cands[0]
    for _lab, (_ex, _ey) in excluded_centres:
        if (cx - _ex) ** 2 + (cy - _ey) ** 2 < d_slot:
            return None
    return si


def main():
    tests = [
        # (centre, expected_slot, description)
        ((1950, 591), 24, "B6 dumbbell t=1650 conf 0.70 -> slot 24"),
        ((1950, 585), None, "B7 dumbbell t=1650 conf 0.27 -> NOTHING"),
        ((1949, 593), 24, "B6 dumbbell t=1655 conf 0.78 -> slot 24"),
        ((1949, 586), None, "B7 dumbbell t=1655 conf 0.17 -> NOTHING"),
        ((1951, 592), 24, "B6 dumbbell t=2041 conf 0.76 -> slot 24"),
        ((1948, 607), 25, "B5 dumbbell -> slot 25 (unaffected)"),
        ((1937, 637), 27, "B3 dumbbell -> slot 27 (unaffected)"),
        ((2020, 554), 4, "A19 dumbbell -> slot 4 (unaffected)"),
    ]
    ok = True
    for (cx, cy), expected, desc in tests:
        got = slot_of_box(cx, cy)
        status = "PASS" if got == expected else "FAIL"
        if got != expected:
            ok = False
        print(f"[{status}] {desc}: got {got}, expected {expected}")
    # Simulated "B6 taken": only B7's detection present.
    dets = [(1950, 585)]  # only B7
    assigned = [slot_of_box(cx, cy) for cx, cy in dets]
    assigned = [a for a in assigned if a is not None]
    if 24 in assigned:
        print("[FAIL] simulated B6-taken: slot 24 still gets a detection "
              f"(from B7) -> {assigned}")
        ok = False
    else:
        print("[PASS] simulated B6-taken: slot 24 gets NO detection "
              "-> it would read EMPTY (take registers)")
    print("ALL PASS" if ok else "SOME FAILED")
    raise SystemExit(0 if ok else 1)


if __name__ == "__main__":
    main()
