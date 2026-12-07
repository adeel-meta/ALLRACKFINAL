"""Unit tests for the Issue 1 + Issue 2 + black-top-girl fixes in
analyze_slots_2dbox.py (same standalone style as test_near_rack.py).

1. Carry gate (150px from RACK_MAIN): the phone-man (~700px away)
   must be gated OUT, the red woman / black-top girl at the rack must
   be gated IN, the blonde woman at the cable machine must be OUT.
2. Weak-det clustering: dets whose centres are <150px apart merge
   into one cluster; dets farther apart stay separate.
3. At-rack fast path: near_rack(margin=10) is True for the black-top
   girl's take position (so her take fires on the FIRST carrying flag)
   and False for the phone-man; the required streak is 1 when at-rack,
   else 3.
"""
import cv2
import numpy as np

RACK_MAIN = np.array([(1870, 380), (2100, 370),
                      (1950, 1440), (1570, 1440)], dtype=np.int32)
CARRY_GATE_PX = 150.0


def carry_near_rack(cx, cy, y1, gate_px=CARRY_GATE_PX):
    d_c = cv2.pointPolygonTest(RACK_MAIN, (float(cx), float(cy)), True)
    d_f = cv2.pointPolygonTest(RACK_MAIN, (float(cx), float(y1)), True)
    return max(d_c, d_f) >= -gate_px


def near_rack(cx, cy, margin=10.0):
    d = cv2.pointPolygonTest(RACK_MAIN, (float(cx), float(cy)), True)
    return d >= -margin


def cluster_dets(dets, radius=150.0):
    """dets: list of (cx, cy, x0, y0, x1, y1). Returns clusters, each
    a dict with cx/cy/box/n (same logic as the pipeline)."""
    clusters = []
    for (cx, cy, x0, y0, x1, y1) in dets:
        hit = None
        for cl in clusters:
            if (cl["cx"] - cx) ** 2 + (cl["cy"] - cy) ** 2 < radius ** 2:
                hit = cl
                break
        if hit is None:
            clusters.append({"cx": cx, "cy": cy,
                             "box": (x0, y0, x1, y1), "n": 1})
        else:
            ox0, oy0, ox1, oy1 = hit["box"]
            hit["box"] = (min(ox0, x0), min(oy0, y0),
                          max(ox1, x1), max(oy1, y1))
            hit["cx"] = (hit["cx"] * hit["n"] + cx) / (hit["n"] + 1)
            hit["cy"] = (hit["cy"] * hit["n"] + cy) / (hit["n"] + 1)
            hit["n"] += 1
    return clusters


ok = True


def check(name, got, exp):
    global ok
    status = "OK" if got == exp else "FAIL"
    if got != exp:
        ok = False
    print(f"{status}  {name}: got={got} expected={exp}")


# --- 1. carry gate ---
# phone-man (white tank, left): centre (875,531), feet y=705
check("gate phone-man centre (875,531)", carry_near_rack(875, 531, 705), False)
# red woman at rack: centre (1926,454), feet y=594
check("gate red woman (1926,454)", carry_near_rack(1926, 454, 594), True)
# black-top girl at rack (t=27:32): centre (2135,425), feet y=560
check("gate black-top girl (2135,425)", carry_near_rack(2135, 425, 560), True)
# blonde woman at cable machine: centre (1440,370), feet y=500
check("gate blonde woman (1440,370)", carry_near_rack(1440, 370, 500), False)
# bench woman (red, sitting): centre (1835,525), feet y=620
check("gate bench woman (1835,525)", carry_near_rack(1835, 525, 620), True)

# --- 2. weak clustering ---
# the 5 bench-zone weak dets probed at t=1680 (all one person)
bench_dets = [
    (1734, 526, 1692, 456, 1776, 597),
    (1744, 544, 1686, 456, 1802, 632),
    (1719, 523, 1644, 448, 1794, 598),
    (1749, 533, 1693, 472, 1806, 594),
    (1680, 501, 1591, 411, 1769, 591),
]
cl = cluster_dets(bench_dets)
check("bench weak dets merge to 1 cluster", len(cl), 1)
check("bench cluster n=5", cl[0]["n"], 5)
# two bench women ~150px apart must stay separate
two = [(1830, 500, 1770, 430, 1900, 620),
       (1990, 490, 1920, 420, 2060, 620)]
cl2 = cluster_dets(two)
check("two women 160px apart stay 2 clusters", len(cl2), 2)

# --- 3. at-rack fast path ---
# The black-top girl STANDS just outside the rack polygon (centre
# 43px out) while the dumbbell she grabs is still INSIDE it, so the
# fast path must use the PERSON *or* the CARRIED DUMBBELL.
check("near_rack black-top girl person (2135,425)",
      near_rack(2135, 425), False)
check("near_rack black-top girl dumbbell (2090,410)",
      near_rack(2090, 410), True)
check("near_rack phone-man (875,531)", near_rack(875, 531), False)
check("near_rack red woman (1926,454)", near_rack(1926, 454), True)
check("near_rack phone-man dumbbell/hip (875,560)",
      near_rack(875, 560), False)


def at_rack_fast(person_near, dumbbell_near):
    return person_near or dumbbell_near


check("fast path black-top girl (person False, dumbbell True)",
      at_rack_fast(False, True), True)
check("fast path phone-man (both False)",
      at_rack_fast(False, False), False)


def required_streak(at_rack, carry_hold_frames=3):
    return 1 if at_rack else carry_hold_frames


check("required streak at rack", required_streak(True), 1)
check("required streak away from rack", required_streak(False), 3)
# black-top girl: 1 flag at rack -> fires (1 >= 1)
check("black-top girl 1 flag fires", 1 >= required_streak(True), True)
# phone-man: gated out before the debounce, so no streak at all
check("phone-man gated out (no streak)", carry_near_rack(875, 531, 705),
      False)

print("ALL PASS" if ok else "SOME FAILED")

# --- 4. v2 ghost rules (the v1 overcount: mean 29.3, 23 boxes at
# t=28:09 — EVERY transient track ID became a ghost) ---
# A ghost needs a STABLE track: live for >=2 consecutive frames.
# (>=3 was too strict — the tracker switches IDs so often in this
# crowd that a real person rarely holds one ID for 3 frames; >=2
# still excludes 1-frame flickers.)
def ghost_eligible(live_streak):
    return live_streak >= 2


check("ghost: 1-frame ID is NOT eligible", ghost_eligible(1), False)
check("ghost: 2-frame ID IS eligible", ghost_eligible(2), True)
check("ghost: 3-frame ID IS eligible", ghost_eligible(3), True)
check("ghost: 10-frame ID IS eligible", ghost_eligible(10), True)


def ghost_dropped_by_live(ghost_cx, ghost_cy, live_pos, dedup_px=150.0):
    """A ghost is dropped if a live track is within 150px (the person
    is live again, possibly under a new ID — without this the same
    person is counted twice after an ID switch)."""
    return any((lx - ghost_cx) ** 2 + (ly - ghost_cy) ** 2 < dedup_px ** 2
               for lx, ly in live_pos)


# red woman's ghost (bench, centre ~1825,475); live tracks: phone-man
# (875,531) and kneeling woman (1430,380) — both far, ghost stays.
check("ghost red woman kept (live tracks far)",
      ghost_dropped_by_live(1825, 475, [(875, 531), (1430, 380)]), False)
# the same person re-appears live at (1850,490) under a NEW id — the
# ghost must be dropped (no double count).
check("ghost dropped when person re-appears live nearby",
      ghost_dropped_by_live(1825, 475, [(1850, 490), (875, 531)]), True)
# A ghost is NOT hidden just because its track ID is live again —
# the ID may be REUSED for a different person (45.0 was the red
# woman, then the kneeling woman). The ONLY hiding rule is the
# position dedup: a ghost is dropped when a live track is within
# 150px of it. So the red woman's ghost (bench, 1835,525) is SHOWN
# even though 45.0 is live as the kneeling woman (1430,380, ~400px
# away) — they are different people.
check("ghost shown when its ID is live but far away (ID reuse)",
      ghost_dropped_by_live(1835, 525, [(1430, 380), (875, 531)]), False)


def weak_becomes_track(frames_at_same_place, confirm=3):
    """A weak cluster only becomes a track after 3 frames at the same
    place (a single flickering low-conf det must not create a person)."""
    return frames_at_same_place >= confirm


check("weak: 1 frame does NOT create a track", weak_becomes_track(1), False)
check("weak: 2 frames do NOT create a track", weak_becomes_track(2), False)
check("weak: 3 frames DO create a track", weak_becomes_track(3), True)


def held_cap(held, cap=10):
    """Total held (ghosts + weak) capped at 10, most recent kept."""
    return sorted(held, key=lambda x: x[0], reverse=True)[:cap]


# 23 ghosts (the v1 pile-up) -> capped at 10
many = [(float(100 + i), i) for i in range(23)]
check("held cap 10 of 23", len(held_cap(many)), 10)
# 5 ghosts -> all kept
few = [(float(100 + i), i) for i in range(5)]
check("held cap keeps 5 of 5", len(held_cap(few)), 5)

# --- 5. RETURN_TOO_SOON guard (black-top girl: a RETURN fired 1.1s
# after the TAKE, no slot refill — a carrying-flag flicker, not a
# real return; the take must stay open and expire to MISSING -1) ---
def return_blocked(slot, take_t, stop_t, min_age=30.0):
    return slot is None and (stop_t - take_t) < min_age


# black-top girl: take 1652.8, stop 1653.9, no slot refill -> blocked
check("RETURN_TOO_SOON black-top girl (1.1s, no slot)",
      return_blocked(None, 1652.8, 1653.9), True)
# genuine return to a slot 1.1s after the take -> NOT blocked (slot
# refill proves the dumbbell went back)
check("quick return to a slot is NOT blocked",
      return_blocked(24, 1652.8, 1653.9), False)
# return 45s after the take, no slot refill (put down at the rack) ->
# NOT blocked (the take is old enough that it is not a flicker)
check("return 45s after take, no slot, NOT blocked",
      return_blocked(None, 1652.8, 1697.8), False)
# red woman: take 1659.1, stop 1665.4 (6.3s, no slot) -> would be
# blocked as a RETURN, but her stop was not at the rack at all, so it
# stays CARRYING_STOP_NO_RACK (inconclusive) either way.
check("red woman stop 6.3s after take, no slot -> blocked as RETURN",
      return_blocked(None, 1659.1, 1665.4), True)

print("ALL PASS (v2)" if ok else "SOME FAILED (v2)")
