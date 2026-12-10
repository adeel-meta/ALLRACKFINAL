# CAM 04 review and person recovery

The operator labelled the clip-start pickup and placement near 87 seconds. The
benchmark script records only these two positive examples; it does not assume
that other footage contains no events. Physical 32-slot calibration is not
available for this camera.

Results on the original MP4, CPU, 0.5 fps output with intermediate equipment
sampling around 3 fps:

- A 0–110 second replay before the person-recovery changes produced review
  cues at 1.33 seconds (possible TAKE) and 84 seconds (possible RETURN), both
  zero points. The RETURN evidence window includes the actual placement.
- After the projection baseline change, a fresh 0–16 second run found the
  TAKE review cue and produced zero projection flips (30.61 seconds elapsed).
  Early samples still display the provisional 32-bin count before the first
  stable projection observation; it is not a physical slot measurement.
- A fresh continuous 0–110 second benchmark after the changes found both
  zero-point review cues at 1.33 and 84 seconds, with zero projection flips;
  55 output samples took 217.85 seconds. This is not a complete 30-minute
  accuracy or speed benchmark.
- On an 83–90 second replay with Person detail enabled, the recovery model
  retained the cap-wearing person as the same visible track at 87 and 89
  seconds; without recovery he was not visible as a track at 89 seconds. The
  runs took 24.51 and 17.47 seconds respectively. Identity continuity over
  the entire take-to-return interval is not established.
- The historic A20 no-event window at source 2715–2723 seconds produced zero
  events both with and without recovery (16.43 and 16.08 seconds); the
  interaction gate did not invoke the recovery model in that window.
- In a 3 fps replay of 84–89 seconds, the previously false carrier label on
  the person overlapping the fixed rack weights disappeared. This check does
  not establish correct person-to-dumbbell attribution for other scenes.
- An in-process Python API test uploaded a five-second clip, completed the
  analysis, fetched the result, and downloaded its review clip (HTTP 200).

Person detail invokes the optional person-only ONNX model around ambiguous
rack interactions. Its weights are supplied under weights/ and must be present
on the deployment host. Review cues are not confirmed ledger entries. These
checks do not validate full-video precision, automatic scoring, 32 physical
slots, native-frame bursts, browser playback, or server deployment.

Additional engineering checks:

- Equipment association now checks the equipment class and permits a short
  non-overlapping motion match only when the remaining detection and track
  are each other's unique plausible candidate. Ambiguous crowded matches
  create a fresh track. This is not proof that a weight belongs to a hand.
- Offline identity stitching rejects overlapping time intervals, gaps longer
  than 60 seconds, and appearance alternatives within .04 similarity. It is
  a conservative identity grouping; it does not rewrite score attribution.
- 26 rule, tracking and preview regression tests pass after these changes.
- `audit_calibration.py` produced the review image and JSON under
  `calibration-review/`: 31 archived boxes, A0 extends beyond the frame, no
  verified empty references. The operator confirmed no verified calibration
  exists. Excluded candidate boxes were not silently added.
- The complete 30-minute default-mode replay finished successfully with
  actual inference and no evidence encoding: 900 output samples at 0.5 fps,
  3343.126 seconds elapsed (55 minutes 43 seconds). `full30-final.json`
  contains seven unconfirmed zero-point review cues: possible TAKE at 1.33s,
  RETURN at 84s, RETURN at 632s, TAKE at 672s, RETURN at 1026.33s, TAKE at
  1130s and RETURN at 1185s. Both operator-labelled action windows were
  surfaced. The other five cues have not been adjudicated. There were no
  scored events and no projection flips. This measures completed runtime
  and review cue coverage, not full-video event precision/recall. It began
  before the conservative offline identity-stitching change above, so its
  identity groups do not validate that later change.

Still requiring evidence: physically verified 32-slot boundaries, hand-to-item
association through the full action, take-to-return identity continuity,
native-frame burst benefits, fully labelled event precision/recall, browser
playback on the deployed server, and server activation. These remain open.

## Subsequent ownership and cue corrections

`CarryOwnership` now gates person/item ownership with consecutive observations,
item motion, a consistent position relative to a single visible person, and a
chest-to-above-feet body region. Overlapping people, weak detections and gaps
reset the association. Persistent fixed rack boxes cannot supply a carry owner.
This is body/item motion evidence, not a pose or hand-keypoint detector; it can
reduce sensitivity and does not establish complete take-to-return ownership.

The boundary review rule rejects pairs with a closer observed continuation at
either endpoint and pairs using an item that stays in the same place before and
after the apparent crossing. This prevents a trajectory from jumping between
two simultaneously visible weights.

Seven scoped fresh-inference replays retained review cues at 1.33, 84 and 632
seconds and suppressed the 672-second possible TAKE. Contact sheets show the
man handling weights beside the floor/bench in that latter window, rather than
a visible rack pickup. Cues at 1026.33, 1130 and 1185 seconds persisted; their
suggested directions are not supported clearly by the inspected frames and
remain unresolved. No points were awarded. These scoped runs do not replace
the earlier full-video benchmark.

`cue-review/observations.json` records the preliminary visual findings;
`cue-review/replay-summary.json` records the seven replay outcomes. Twenty-nine
rule, identity and preview tests pass after these corrections. Physical slot
calibration, actual hand evidence, and reliable event attribution remain open.

## Saved CAM 04 zones and WebM replays

The supplied `calibration (5).json` was saved byte for byte as
`backend/pipeline/calibrations/cam04.json`. It supplies the main rack, centre
rack and mirror polygons in the 2560×1440 camera coordinate system. It contains
no physical slot boxes or empty references. The pipeline uses this profile by
default. Evaluation loads it through the authenticated console and retains
intentional browser overrides for the same profile. Local login and profile
retrieval on port 8000 returned HTTP 200 after restart.

Both WebM inputs are 1680×1050 screen recordings with a VLC menu and borders.
Their camera image is 1612×908 at offset (34, 90). The temporary camera copies
use the FFmpeg filter `crop=1612:908:34:90` and H.264 (`-preset ultrafast -crf 15`).
For `test2.webm`, `fps=3:start_time=0:round=up:eof_action=pass` ran before the
crop to keep the temporary file smaller. The original files remain available.
Timestamps below are relative to each clip.

The unmodified full `test.webm` run with the saved zones completed 679 samples
at 3 fps in 582.01 seconds. It produced zero events, carry starts and carry
stops. Projection was 32 throughout, with 74 raw changes and zero held flips.
This run scales the zones across the full recording, including the VLC frame.

With the camera crop, `test.webm` at 20–40 seconds produced zero events and
zero carry starts and stops in 60 samples at 3 fps. Projection initialized and
reached 22 at the last sample. The operator-labelled pair taken at 26–28
seconds was still missed. The source crop changes alignment and does not supply
the missing held-weight evidence or establish a physical slot count.

The full cropped `test.webm` replay also completed at 3 fps (679 samples,
906.272 seconds). It produced zero events, zero carry starts and stops, 53 raw
projection changes and one held projection change. The provisional first
sample was 32, and the run ended at 20 projection bins. The known pickup was
still missed. A separate crop probe with `dumbbell-v3` found isolated weight
detections. The probe did not establish a continuous held-weight track at the
pickup and did not change the production model. Results and camera overlays
are in `new-calibration-tests/`.

### Completed `test2.webm` replay

The cropped `test2.webm` copy completed all 1,659 samples at 3 fps in
1056.775 seconds (17:37). It produced zero confirmed events, zero review
cues, zero carry starts or stops, and zero points. There were 123 raw and
6 held projection changes. The initial provisional count was 32 and the last
sample had 19 projection bins. The full output is
[`test2-cropped-full-3fps.json`](new-calibration-tests/test2-cropped-full-3fps.json).

The grey-cap person takes a pair around 30–32 seconds. The camera crop and
saved zones align with the rack in the pickup frames. The tracker retains
the person as T5 through the reach and departure, with weak person boxes
around 30.67–31 seconds. The detector first sees a held weight off the rack
at 32.67 seconds. The system marks T5 as carrying from 33.00 through 34.00
seconds. By the first carrying sample, the weight is about 55 pixels outside
the rack polygon in the 1612×908 crop, beyond the pickup proximity gate.
The system therefore has evidence of carrying after the pickup and misses
the pickup itself. The
[`pickup overlay`](new-calibration-tests/test2-pickup-detector-review.jpg)
shows the source frames and detections. The 20–40 second uncropped replay
also emitted zero events and zero carry starts.

The local console profile and operator session were verified on port 8000.
Eight focused frontend and 30 Python regression tests passed. The original
`test2.webm` is at `/home/waisf/Videos/Screencasts/test2.webm`. To reproduce
the calibrated replay, generate the camera crop with the filters above and
run `scripts/run_allrack.py` with `--sample-fps 3` into a new output directory.
The default configuration uses the saved CAM 04 profile. Both known pickups
remain missed. Physical slot calibration and reliable detection at the
moment the weight leaves the rack remain open.

### Screenshot run #28 review

The saved local Evaluation run matches the screenshot: `test.webm`, 679
samples, 134 raw changes, zero held changes, nine review cues and zero points.
Each cue was compared against nine camera-cropped source frames at one-second
intervals. The JSON preserves the exact cue timestamps and observations.
[`Run #28 observations`](new-calibration-tests/run-28-review/observations.json)

| Clip time | Suggested action | What the reviewed footage shows |
| --- | --- | --- |
| 0:17.33 | TAKE | Standing beside the rack. No visible pickup. |
| 0:28.00 | TAKE | Matches the visible pair pickup at 0:26–0:28. |
| 0:32.67 | TAKE | Handoff beside the bench after the pickup. |
| 0:37.33 | RETURN | The seated person still has the weights. |
| 0:40.67 | TAKE | The same weights are being handled at the bench. |
| 0:45.00 | RETURN | The weights remain with the seated person. |
| 0:50.67 | TAKE | The same weights are still by the seated person. |
| 1:26.00 | RETURN | Bench use. No visible rack placement in the cue window. |
| 2:24.33 | RETURN | Weights in use beside the bench. No visible rack placement. |

One of nine cues had visible support. Eight had no visible matching rack action
in the sampled windows. This review checks the saved cues. Measuring recall
would require a full event inventory for the clip. The 0:28 cue was an
unconfirmed suggestion in the original run and carried zero points. The new
calibrated replays above still miss the known pickup as an event.

## Event matching and scoring, 10 December 2026

The old matcher could credit a RETURN to a different dumbbell carried by the
same person, or to the sole expired TAKE. The matcher now requires a unique
continuous equipment track or a verified vacancy from a physical slot. When
those signals identify different pickups, the placement stays at zero points.
The returner receives +1 for a verified match, including after a handoff or a
late return. The grace deadline proposes −1 only when the pickup's verified
vacancy remains visibly empty. With insufficient evidence, the TAKE stays
open. Confirming an unresolved RETURN in the Event Log preserves zero points.

Pickup confirmation requires an observed weight on the rack before departure.
Return confirmation requires observed carrying into the rack, release, and
three seconds of settling. Equipment associations break at ambiguous overlaps
and across missing samples. A separate review rule uses a recent rack approach
and intermittent dumbbell detections moving away. It creates a short source
clip around the approach. It leaves the person, physical slot, and points
unassigned.

The saved CAM 04 rack and mirror zones were used for the checks below. The two
WebM entries use the 1612×908 camera viewport copies described above. The
official slot calibration remains incomplete. Time ranges use each source's
own display clock.

| Source and window | Samples | Verified output |
| --- | ---: | --- |
| `test.webm`, 0:19–0:45 at 3 fps | 78 | Possible TAKE at 0:26.67 with a 0:21.67–0:36.67 review clip. Zero scored returns. |
| `test2.webm`, 0:23–0:48 at 3 fps | 75 | Possible TAKE at 0:30.33 with a 0:25.33–0:40.33 review clip. Zero scored returns. |
| CAM 04 30-minute cut, 0:00–0:13 at 3 fps | 39 | Clip-start TAKE cue at 0:01.33. The evidence starts at 0:00. Zero points. |
| CAM 04 30-minute cut, 1:18–1:39 at 3 fps and 1:21–1:35 at 5 fps | 63 / 70 | The known 1:27 placement remains unresolved in both replays. Zero points. |
| Full-source 61:29–61:44 at 3 fps and 61:30–61:40 at 5 fps | 45 / 50 | The known pickup around 61:33 remains unresolved with the saved profile. |
| Full-source 69:14–69:30 at 3 fps | 48 | The known late placement around 69:21 remains unresolved. |
| A20 full-source no-event control, 45:10–45:25 at 3 fps | 45 | Zero TAKEs, RETURNs, review cues, or points. |

The pose probe on the native 1:27 placement found one wrist inside the rack
polygon by 1:26.33, both by 1:27.33, and both outside by 1:29.67. The equipment
observations did not establish a carried weight through that placement or an
independent before-and-after slot change. A rack crop probe with the existing
equipment models also failed to track the dumbbell through release. The wrist
timing gives a target for future hand-region detection and slot calibration.
The paired replay should include footage before the known clip-start pickup.
The original file provides that lead-in, around 50:27 on its source clock.

The new departure filter also found a single TAKE cue at 0:30.33 when replayed
offline against the 1,659 saved `test2` observations. This check reran the filter
on saved boxes and tracks. The current sample windows do not establish accuracy
for the full clips or the deployed live feed.

Verification passed 38 Python tests, 66 Bun tests including the isolated
PostgreSQL ledger, and TypeScript typechecks. The tests cover a matched return,
an on-deadline handoff, a verified late return, an occluded grace deadline,
conflicting evidence, a duplicate proposal, and an unresolved review staying
at zero points. An in-process API run uploaded a remuxed extract of the clip
start, returned one zero-point review cue, and served its MP4. The running
console and the deployed server still use their previous builds.

## Calibrated rack position pilot

Full-resolution frame comparisons reveal an upper-rack position that is
occupied before the pickup, empty during the gap, and occupied again after
the placement. The rack-wide slot number is unknown. The crop covers
`x=2009–2036, y=541–555` in the original 2560×1440 recording. Its two
appearance references were taken from the pickup lead-in and departure at
50:22–50:25 and 50:30–50:33. The later return frames were held out of these
references.

The 3 fps pilot uses a two-reference appearance comparison, ten seconds of
continuous visible slot evidence, and wrist contact from one locally tracked
person over multiple samples. It passes those observations to the same
vacancy matcher and scorer as Evaluation. The pickup and return use separate
local person tracks. Their link is the intervening vacancy.

| Replay | Samples | Output |
| --- | ---: | --- |
| Original 50:18–52:20 | 366 | TAKE at 50:27.67, matched RETURN at 51:56.67, one +1 after 89 seconds. |
| Original 45:10–45:25, A20 no-event control | 45 | Occupied throughout, zero events and zero points. |

The placement is visible in the 30-minute cut around 1:27–1:30. The pilot's
closest return wrist observation was at 1:28.67, about 16 pixels from the
crop centre. The slot became visibly occupied at 1:29.67 and held for ten
seconds. A later pickup at a neighbouring position in the same replay
produced no new event for this calibrated position.

The result exercises actual footage and proposes a point in replay output.
It has no member assignment or ledger side effect. This pilot validated one
camera position and one matched cycle before the Evaluation integration below.
The other positions and the two WebM pickups still require follow-up
calibration and verification.

Reproduce on the original recording with the repository's local Python
environment. The script writes JSON to standard output.

```sh
.venv-native/bin/python verification/cam04-20261124/verify_slot_appearance.py "$CAM04_RECORDING"
```

## Evaluation integration

The standard Python Evaluation entry point now reads the saved CAM 04
reference during native 2560×1440 analyses when both fixed rack landmarks
match. A held appearance change triggers the same local wrist verifier used
by the pilot. Confirmed interactions join the regular scoring pass. An
existing carrying observation at the calibrated position can provide the
interaction evidence for that change without adding a duplicate event.
A change with unresolved wrist evidence produces a zero-point review cue.
The saved clip includes the approach before a confirmed action.

This reference describes one physical position. Its vacancy breaks when the
position goes unobserved for more than four seconds. The single-position
path proposes no grace penalty. Operator-supplied 32-slot calibration takes
precedence, and the reference is inactive in runs using skipped inference
frames. The projected rack count stays separate from these observations.

The five additional reference checks at original source seconds 2710, 3130,
3246, 3304, and 3516 each read occupied for all twelve 1 fps samples. A separate
lower position became empty near 1:34 in the cut and stayed empty through
the six-minute check. The first integration covered only the native upper
position. The additional positions and viewport support are described below.

The full pickup-to-return replay needs footage before the pickup. Use the
original recording or an extract with that lead-in when checking this pair
in Evaluation. The 30-minute cut begins during the pickup. Docker and the
cPanel package include the existing pose model needed by the local verifier.

| Standard replay | Samples | Verified output |
| --- | ---: | --- |
| Original 50:18–52:20 at 1 fps | 122 | TAKE at 50:28 and RETURN at 51:57 with the same take ID. Two supported interactions, one proposed +1, zero penalties, and two H.264 evidence files. |
| A20 control 45:10–45:25 at 3 fps | 45 | Zero events and zero points. |
| API upload of the stream-copy excerpt at 3 fps | 366 | TAKE 11.67 seconds into the extract, matched RETURN at 100.67, one proposed +1. Both MP4 clips downloaded with HTTP 200. |

The original replay produced the +1 through the new evidence path with zero
carry starts or stops from the full-frame dumbbell detector. The 1 fps TAKE
evidence starts at 50:24, and the RETURN evidence starts at 51:54. Both
clips cover the approach and the change in slot appearance.

Forty-four Python regression tests, TypeScript typechecks, and Compose and
packaging syntax checks passed. The code and replay checks were local.
See [the Evaluation results](evaluation-slot-replay.json) for both sampling
rates, evidence windows, and the A20 control.

## Neighbouring pickup and the WebM pair

Evaluation now also recognizes the measured CAM 04 player viewport in the
original 1680×1050 WebM recordings and in the 1612×908 camera crops. Both
rack landmarks still have to match. The fixed viewport has a one-native-pixel
vertical offset after resampling. Native frames retain their original landmark
check.

Two adjacent upper pockets empty during the WebM pickup. The paired reference
requires both pockets to agree on occupancy and two distinct wrists from one
tracked person to reach the calibrated grips. It records one paired interaction.
A partial refill stays unresolved and an overlapping regular item event blocks
a duplicate paired event. The two WebMs capture the same physical action with
different start times, so they provide a repeatability check across captures.
The paired appearance references use `test2.webm` at 0:26–0:29 and
0:33.33–0:36. The returner can approach from the far side of the rack. For
that approach the wrist check requires separate visits by both hands to the
placement area.

The native lower position is independent of the original upper position. Its
short 5 fps wrist check sees the hand near the grip before the position first
becomes visibly empty at 1:34. A vacancy at one position cannot be closed by a
placement at another. The lower position remained empty through the six-minute
check. Its references use 1:30–1:33 and 1:38–1:41 in the native cut.

The earlier late-pair hypothesis needs separate evidence. The original footage
around 61:32 shows two lower rack pockets opening, near native pixels
`(1990,636)` and `(1979,653)`. The placement around 69:21 fills upper pockets
near `(2021,458)` and `(2025,470)`. Two dumbbells are still visible on the floor
after that placement. These observations establish distinct rack positions.
They leave the identity of the returned weights unresolved, so the two actions
cannot serve as a verified late scoring pair.

| Standard Evaluation source | Result |
| --- | --- |
| Original `test.webm`, 0:20–0:51 at 3 fps | One confirmed paired TAKE at 0:28.00, still open at the end, zero RETURNs and zero points. |
| Original `test2.webm`, 0:24–0:57 at 3 fps | One confirmed paired TAKE at 0:31.67, still open at the end, zero RETURNs and zero points. |
| `test2.webm` bench-side transfer, 0:35–0:51 at 3 fps | Zero confirmed interactions and zero points. One clip-start review cue appears for a weight already near the rack. The calibrated pair stays empty over all 48 samples. |
| Original native 50:18–52:20 at 1 fps | The upper TAKE at 50:28 and RETURN at 51:57 still produce one +1. The lower TAKE at 52:01 opens its own vacancy and stays at zero points. |
| Native 30-minute cut, 1:29–1:50 at 3 fps | The lower TAKE at 1:34.00 is confirmed and stays open at zero points. |
| A20 control, original 45:10–45:25 at 3 fps | Zero events and zero points across 45 samples, with both native references enabled. |
| `test2.webm` late placement, 7:34–8:08 lossless viewport extract at 1 fps | Confirmed RETURN about 18 seconds into the extract. The earlier pickup is outside the extract, so the RETURN stays unlinked at zero points. |

Both WebM pickup replays include the bench-side transfer. The TAKE evidence clips
include the approach. The full-duration appearance scan of `test.webm` also
found a single attributable pair vacancy and no verified refill of those two
pockets. This full-duration scan checks the calibrated pair at 3 fps.
The other rack positions use the standard detector path and their own
reference evidence where available.

The longer `test2.webm` recording shows the pair placed back around 7:49–7:51.
The first reading with both pockets occupied is at 7:51.33 in the 3 fps
placement window. The previous uninterrupted-hold rule could move the
reported transition to 8:36 after short obstructions of the rack. The hold
now pauses across brief gaps and excludes hidden time from the ten visible
seconds required. Longer gaps still break the proof.

The full `test2.webm` rack-reference replay read 1,659 samples at 3 fps and
verified two interactions. TAKE at 0:31.67 and RETURN at 7:51.33 share one
vacancy and one take ID. The scorer proposed +1 for the late return after
440 seconds, with zero penalties. This is a replay of the reference and
scoring path over the full source. The scoped Evaluation runs exercise the
full-frame detector alongside the same path. Single-position and paired
reference evidence still leave grace penalties to full slot calibration.

The final checks passed 48 Python regression tests and the TypeScript
typecheck. The [multi-position replay results](multi-position-replay.json)
include the scoped Evaluation runs, no-event controls, and full-source
`test2.webm` reference replay. These changes remain local.

The full `test2.webm` standard Evaluation replay subsequently finished in
19 minutes 12 seconds on this CPU. It processed 277 detector samples at
0.5 fps and recorded 1,576 visible rack-reference samples at 3 fps.
Exactly two interactions were supported. TAKE at 0:31.67 and RETURN at
7:51.33 linked by take ID 1 and produced one proposed +1 for the 440-second
return. There were zero penalties or unresolved interactions. The
calibrated pair changed even though the projection bins showed 32 → 32.
The TAKE and RETURN evidence clips were re-encoded through the actual
held confirmation at 8:04.

## Native actions at 61:32 and 69:21

The lower heavy-pair reference uses 61:27–61:30 for occupied patches and
61:36–61:39 for empty patches. The upper-end pair uses 69:15–69:18 for empty
patches and 69:27–69:30 for occupied patches. The lower pickup uses two
separate grip regions. The upper placement uses two successive wrist visits
to the upper reach area. An upper-end pickup stays in review until its own
grip evidence has been calibrated. Each pair has a separate vacancy history.

The rack-reference check now reads the intermediate frames that Evaluation
already decodes. A run can publish person and equipment samples at 1 fps
while checking appearance at 3 fps. This adds only patch comparisons on the
intermediate frames. The hold still counts elapsed visible seconds, and the
pose model still runs only around a held change.

Two independent landmarks register the view before the patch comparisons.
The original upper native landmark included equipment that changes during
use. At 69:21 its mean pixel error was about 20 on a correctly aligned
recording, above the registration limit of 18. A fixed wall-trim patch now
supplies the upper native landmark. The limit and WebM landmarks stay the
same. After registration recovered, the upper refill became visible and
revealed a second issue. One wrist sample had no track ID even though the
body box aligned with the same tracked person before and after it. The
local pose verifier bridges such a gap only with one plausible body and
at least 0.70 box overlap with the same track on either side, within 0.4
seconds per side. Unresolved competition still triggers review.

| Replay | Result |
| --- | --- |
| Original 61:25–61:52, standard Evaluation at 1 fps | Lower pair TAKE at 61:32.67. The TAKE stays open at 0 points. |
| Original 69:05–69:40, standard Evaluation at 1 fps | Upper pair RETURN at 69:23, after first wrist contact near 69:19.4. The RETURN has no take ID and scores 0. The 15-second H.264 evidence clip covers the reach through visual confirmation. |
| Original 61:25–69:40, continuous patch replay at 3 fps | Both interactions were supported. The lower vacancy and upper refill could not be linked. The lower TAKE stayed open, with zero points for both events. |
| A20 control 45:10–45:25, standard Evaluation at 1 fps | Zero events, review cues, and points. |
| Original 50:18–52:20, standard Evaluation at 1 fps | Upper TAKE at 50:27.67, upper RETURN at 51:56.67, and one proposed +1. The lower TAKE at 52:01 has a separate take ID and stays open at 0 points. |

The [native replay results](native-separated-replay.json) contain the
timestamps, evidence windows, and diagnostics. Evaluation displays verified
rack interactions separately from projection-bin counts and shows the take
ID on linked events. A clip that starts during a pickup still needs the
source lead-in to prove the prior rack state.

Final checks passed 52 Python regression tests, 66 Bun tests and both
TypeScript typechecks. The isolated PostgreSQL tests verified that an
unmatched RETURN stays at zero when confirmed and that concurrent
confirmation awards points once. The rest of the rack still needs verified
slot geometry.

The archived 2D calibration contains 31 boxes. Its A0 box extends to
`y=1451.1` in a 1440-pixel frame. A direct intersection check found zero
overlapping box pairs. The two upper-end patches used for the 69-minute
placement are above the old A24 box. The archive remains a historical
reference with incomplete physical coverage. The [coverage overlay](native-slot-coverage.jpg)
shows the measured patches and the archived bounds on an actual frame.
