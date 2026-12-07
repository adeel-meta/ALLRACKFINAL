"""Test the RETURN matching algorithm used by analyze_slots_2dbox.py
(person+dumbbell PRIMARY + holder link, Improvements 1 & 2).

This mirrors the exact matching sequence in the carrying-STOP handler:
  1. returner's own open take (by track_id)  -> mis-rack safe
  2. the refilled slot's open take (by slot)  -> return by someone else
  3. expired take by slot, then by track_id  -> late return after MISSING
  4. fallback: oldest expired slot=None take (occluded / B7 source),
     else oldest expired take overall (mis-racked late return) -> the
     returner still gets +1, flagged late_ambiguous
  5. else RETURN_NO_TAKE

Each case simulates the pending/expired lists and the match loop.
"""
import copy

def match_return(tid, slot, pending_takes, expired_takes):
    """Mirror of the RETURN handler's matching (returns (kind, closed, ambig)).
    kind: 'person' | 'slot' | 'expired_slot' | 'expired_person' |
          'fallback_null' | 'fallback_oldest' | None
    """
    _match = None
    _kind = None
    _ambig = False
    for _tk in pending_takes:
        if _tk["track_id"] == tid:
            _match = _tk
            _kind = "person"
            break
    if _match is None and slot is not None:
        for _tk in pending_takes:
            if _tk["slot"] == slot:
                _match = _tk
                _kind = "slot"
                break
    _late = None
    if _match is None:
        if slot is not None:
            for _tk in expired_takes:
                if _tk["slot"] == slot:
                    _late = _tk
                    _kind = "expired_slot"
                    break
        if _late is None:
            for _tk in expired_takes:
                if _tk["track_id"] == tid:
                    _late = _tk
                    _kind = "expired_person"
                    break
        if _late is None and expired_takes:
            _null_exp = [_tk for _tk in expired_takes
                         if _tk.get("slot") is None]
            _pool = _null_exp or expired_takes
            _late = min(_pool, key=lambda _tk: _tk["t"])
            _kind = ("fallback_null" if _null_exp else "fallback_oldest")
            _ambig = True
    _closed = _match if _match is not None else _late
    return _kind, _closed, _ambig

cases = []
# 1. MIS-RACK: take slot 24 (track 1.0), return to slot 25 by same person.
pend = [{"slot": 24, "track_id": 1.0, "take_id": 1, "t": 100.0}]
kind, closed, _ambig = match_return(1.0, 25, pend, [])
cases.append(("mis-rack (take 24, return 25, same person)",
              kind == "person" and closed is not None and closed["slot"] == 24,
              f"kind={kind} closed_slot={closed['slot'] if closed else None}"))

# 2. RETURN BY OTHER, same slot: take slot 24 (track 1.0), return by track 2.0 to slot 24.
pend = [{"slot": 24, "track_id": 1.0, "take_id": 1, "t": 100.0}]
kind, closed, _ambig = match_return(2.0, 24, pend, [])
cases.append(("return by other (take 24 by 1.0, return 24 by 2.0)",
              kind == "slot" and closed is not None and closed["track_id"] == 1.0,
              f"kind={kind} closed_taker={closed['track_id'] if closed else None}"))

# 3. LATE RETURN BY OTHER after MISSING: take slot 24 expired (holder cleared),
#    return by track 2.0 to slot 24.
exp = [{"slot": 24, "track_id": 1.0, "take_id": 1, "t": 100.0,
        "holder_cleared": True}]
kind, closed, _ambig = match_return(2.0, 24, [], exp)
cases.append(("late return by other (expired 24, return 24 by 2.0)",
              kind == "expired_slot" and closed is not None,
              f"kind={kind}"))

# 4. LATE RETURN BY TAKER, mis-racked: take slot 24 expired, return by track 1.0 to slot 25.
exp = [{"slot": 24, "track_id": 1.0, "take_id": 1, "t": 100.0,
        "holder_cleared": True}]
kind, closed, _ambig = match_return(1.0, 25, [], exp)
cases.append(("late return by taker, mis-racked (expired 24, return 25 by 1.0)",
              kind == "expired_person" and closed is not None,
              f"kind={kind}"))

# 5. NO TAKE: nothing pending/expired -> RETURN_NO_TAKE.
kind, closed, _ambig = match_return(3.0, 25, [], [])
cases.append(("no take at all -> RETURN_NO_TAKE",
              kind is None and closed is None,
              f"kind={kind}"))

# 6. RETURNER HAS OWN TAKE + another person's take on the refilled slot:
#    person-first must close the returner's own take (not the slot's).
pend = [{"slot": 24, "track_id": 1.0, "take_id": 1, "t": 100.0},
        {"slot": 25, "track_id": 2.0, "take_id": 2, "t": 110.0}]
kind, closed, _ambig = match_return(1.0, 25, pend, [])
cases.append(("person-first beats slot (returner 1.0 has take 24; slot 25 is 2.0's)",
              kind == "person" and closed is not None and closed["take_id"] == 1,
              f"kind={kind} closed_take_id={closed['take_id'] if closed else None}"))

# 7. OCCLUDED / excluded-source take (slot None, e.g. B7) expired;
#    a DIFFERENT member re-racks a dumbbell into slot 24. Before the
#    fallback this was RETURN_NO_TAKE (no +1); now it closes the
#    oldest null-slot expired take and the returner gets +1.
exp = [{"slot": None, "track_id": 46.0, "take_id": 2, "t": 1652.8,
        "holder_cleared": True}]
kind, closed, ambig = match_return(99.0, 24, [], exp)
cases.append(("occluded take (slot None, expired) re-racked by other",
              kind == "fallback_null" and closed is not None
              and closed["take_id"] == 2 and ambig is True,
              f"kind={kind} closed_take_id={closed['take_id'] if closed else None} ambig={ambig}"))

# 8. MIS-RACKED late return by other: expired slot-24 take, return to
#    slot 25 by track 2.0 (not the taker). No slot/track match, so the
#    fallback closes the oldest expired take.
exp = [{"slot": 24, "track_id": 1.0, "take_id": 1, "t": 100.0,
        "holder_cleared": True}]
kind, closed, ambig = match_return(2.0, 25, [], exp)
cases.append(("mis-racked late return by other (expired 24, return 25)",
              kind == "fallback_oldest" and closed is not None
              and closed["take_id"] == 1 and ambig is True,
              f"kind={kind} closed_take_id={closed['take_id'] if closed else None} ambig={ambig}"))

# 9. Fallback prefers the OLDEST null-slot expired take when two exist.
exp = [{"slot": None, "track_id": 28.0, "take_id": 1, "t": 1659.1,
        "holder_cleared": True},
       {"slot": None, "track_id": 46.0, "take_id": 2, "t": 1652.8,
        "holder_cleared": True}]
kind, closed, ambig = match_return(99.0, 24, [], exp)
cases.append(("fallback prefers oldest null-slot take (1652.8 over 1659.1)",
              kind == "fallback_null" and closed is not None
              and closed["take_id"] == 2,
              f"kind={kind} closed_take_id={closed['take_id'] if closed else None}"))

# 10. NO TAKE: nothing pending/expired -> still RETURN_NO_TAKE (the
#     fallback must not invent a take when none is outstanding).
kind, closed, ambig = match_return(3.0, 25, [], [])
cases.append(("no take at all -> RETURN_NO_TAKE (fallback does not fire)",
              kind is None and closed is None and ambig is False,
              f"kind={kind}"))


ok = True
for name, passed, detail in cases:
    print(("OK  " if passed else "FAIL") + f" {name} [{detail}]")
    if not passed:
        ok = False
print("ALL PASS" if ok else "SOME FAILED")
