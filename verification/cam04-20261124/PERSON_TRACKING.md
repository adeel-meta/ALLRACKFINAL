# CAM 04 person ID continuity

At 28.00s in `test2.webm`, the grey-cap person's detection scored 0.91 and
overlapped the previous track's prediction by 0.911 IoU. The appearance
similarity dropped to 0.516, below the 0.55 cutoff. This rejected an otherwise
strong spatial match. The tracker assigned a different retained ID that had
already been used for the bench person. A similar rejection occurred at 40.00s
with 0.544 IoU and 0.438 appearance similarity. These were association failures
with person detections present.

The native CAM 04 crowd clip exposed a second failure. Near 85s the detector
produced a box spanning two overlapping people. The appearance match then
carried the blonde person's track onto the blue-hoodie person. Both tracker
versions still share that ID between those two subjects. A tracker needs usable,
separate detector boxes to resolve that overlap reliably.

The change permits moderate appearance drift for a confirmed active track last
seen within one second. The predicted box must overlap by at least 0.50 IoU, the
appearance score must reach 0.40, and neither the detection nor track can have
an alternative whose overlap is within 0.20 IoU. Lost tracks still use the
standard appearance gate. This preserves a plausible active match before a
dormant look-alike can claim it.

## Measured replay

Both versions saw identical raw detections at 3 fps. Each replay tracked from
the start of its source. The labels match visible people to selected raw
detections. A switch counts when the ID changes between two assigned anchors
for the same subject. Missing assignments are counted separately. A shared ID
was assigned to more than one labelled subject during the reviewed window.
The sample counts describe the complete tracking replay. The identity metrics
cover the labelled anchors only.

| Clip and inspected window | Samples / anchors | ID switches | Missing assignments | Shared IDs | Tracking replay time |
| --- | ---: | ---: | ---: | ---: | ---: |
| Cropped `test2.webm`, 24–46s | 141 / 48 | 10 → 3 | 0 → 1 | 2 → 0 | 22.181s → 24.258s |
| Native CAM 04, 82–93s | 294 / 39 | 7 → 2 | 10 → 7 | 1 → 1 | 67.232s → 72.017s |

The missing `test2.webm` assignment occurred at 29.67s while the grey-cap
person turned toward the rack. The full Evaluation pipeline replayed 0–47s of
the same clip, producing 141 samples and zero scored events. At 80–94s on the
native clip, both versions completed 42 full Evaluation samples with zero
events. The pair pickup still needs better held-dumbbell evidence. Tracker
timings are single CPU measurements including decode, person detection, and
trace collection. All 32 rule, tracker, and preview regressions passed.

The comparisons do not measure full-video tracking accuracy or identify gym
members. Next, improve the person detector around overlap and prevent merged or
partial boxes from degrading the appearance gallery. Add labelled examples
where different people overlap and reappear with similar clothing before
changing recovery rules.

## Actor attribution for rack events

Tracks 229 and 230 in the earlier Evaluation run were IDs allocated by
the rack verifier. They had zero video frames. The verifier now aligns
the wrist actor's body boxes with the full-frame tracker. It needs two
unambiguous observations for an assignment. Across one short ID switch,
it requires two observations on either side and body continuity. The
event uses the real track at the end of that interaction. If attribution
is unresolved, the event displays “Person track needs review.”

The `test2.webm` attribution replay used full-frame person tracking at
3 fps through 8:02, plus continuous calibrated patch reads through 8:07,
local wrist verification, and the canonical scorer. The TAKE at 0:31.67
used Track 22. During the RETURN, the full-frame tracker switched from
Track 34 to Track 147 while the local pose track remained continuous.
The RETURN at 7:51.33 used Track 147 and proposed +1 under Take #1.
The two episodes show the grey-cap actor. Their full-video appearance
groups still differ, and the track galleries contain stronger alternative
matches than the similarity between Tracks 22 and 147. The scorer kept
the equipment link independent of the appearance groups.

Rack Event Tracks opens with tracks that contributed to an event. Other
tracks remain available on demand. New Event Log proposals include the
run-local take ID. Isolated PostgreSQL tests verified that a confirmed
missed re-rack debits the original taker by one and that a different
returner can receive one point for the same take.

## Persistent member suggestions

Evaluation uses enrolled member portraits from PostgreSQL and the local
portrait directory. At least three distinct face samples must agree on
one member near an interaction. A close second candidate, conflicting
matches, and missing face samples leave the event unidentified. A missed
re-rack uses the face evidence around its pickup. A return uses the
returner's own samples. Each suggestion is saved separately from the
operator's verified member ID. Only operator confirmation applies points.

A controlled test enrolled the two side portraits of one stored member
and held out the front portrait. Four face samples from the held-out
portrait were used for each of two distinct track IDs an hour apart on
the analysis clock. Both resolved to the same member. This test checks
the models and the member ID link. In the real `test2.webm` windows at
28–34 and 466–474 seconds, no face sample passed the minimum size and
detection checks. Both events remained available for manual member review.
The A20 API smoke test loaded the enrolled profile and returned no events
or points.

[Pickup ID comparison](person-tracking/test2-tracking-comparison.jpg) ·
[Crowded return comparison](person-tracking/cam04-crowd-overlay.jpg) ·
[Test2 metrics](person-tracking/test2-metrics.json) ·
[Crowd metrics](person-tracking/cam04-crowd-metrics.json)

## Reproduce

Save the previous tracker from `git show d409b52:identity/retained_botsort.py`.
Use `trace_person_tracking.py` with that file as `--tracker-source` for the
baseline and omit the option for the candidate. Run through `--until 47` with
`--trace-from 23` on the camera-only `test2.webm` crop described in
[`REPORT.md`](REPORT.md). Run through `--until 98` with `--trace-from 79` on the
native `CAM04-20261124-last30min-0952-1022.mp4`. Compare the two traces with
`compare_person_tracks.py` using the corresponding `person-anchors-*.json`.
Set `PYTHONPATH=.` from the checkout and use the local Python environment.
