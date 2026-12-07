# ALL Rack — Dashboard Integration Verification + Snapshot Bug Fix
Date: 2026-12-02 (PKT ~18:46–19:35). Console: user's PC, Bun on 127.0.0.1:8130, SQLite data/console.db.

## Snapshot bug — ROOT CAUSE + FIX (done)
- `console/dist/assets/events-evidence.js?v=2` defines `window.__allrackStampEvidence`
  (captures the real CAM 04 frame at ev.t, sets `ev.evidence` + `ev.equip` =
  "Slot N · Dumbbell/Barbell"), but NOTHING ever called it — grep over dist/
  + server.js found only the definition. Dead code since 1 Dec.
- Server `pushLiveEvents` already accepted/stored `evidence` (data:image → `img`),
  and the Events page already renders a data:image `img` as the real frame.
  Only the call was missing.
- FIX (extension pattern only): new file `console/dist/assets/events-evidence-wire.js`
  (6,502 B) + tag `<script src="./assets/events-evidence-wire.js?v=1" defer>` in
  `console/dist/index.html` line 32 (right after events-evidence.js?v=2).
  It wraps `window.fetch` and, for POST /actions `pushLiveEvents` only, stamps
  each evidence-less RETURN/MISSING event with the real frame via
  `__allrackStampEvidence` against the Lab video still in the page, before the
  request goes out. All other actions pass through byte-identical; any failure
  forwards the original request unchanged (fail-open). No bundle/server.js edits,
  no scoring changes (grace 300s, +1/-1, 5s carrying window, 32 slots untouched).
- Verified in a fresh tab: `__allrackEvidenceWire = {installed:true, version:1,
  stamped:1, failed:0}` after the test push; stamp unit test on {t:33, RETURN,
  slot:23} returned a real frame (data:image/jpeg, 389,259 chars, equip
  "Slot 23 · Dumbbell", conf null — honest, no invented confidence).

## Chain verification (each link)
1. Lab run on test.webm (3:46, 227 samples) — RAN, 0 events. Fresh full run
   #16 (saved 14:30:34Z): raw 0, held 0, scored +0/−0, inconclusive 0,
   pending 0, net 0, events_json []. Live polls showed slots 32→30→31, but
   the flips did not survive as events (non-deterministic under load 16–25
   on 4 cores; run #10 on the same file scored 2 confirmed flips). NOTE: no
   stored Lab run (1–16) has EVER produced a scored event from test.webm —
   grace 300s cannot expire inside 226s, and returns need a carrying STOP
   the Lab did not confirm. The Lab→Push button click is therefore
   UNTESTABLE from test.webm; see link 3 for the push-path proof instead.
   (Run 1 died at ~13:52 when the CDP Chrome restarted; run 2 completed.)
2. Accept an event in the Lab — NOT EXERCISABLE (0 events in run #16).
   The UI exists: per-event Accept/Re-check/Reject + "Push 0 Accepted
   Event(s) to Console" button rendered.
3. Push to Console — VERIFIED via the wire with real Lab parameters
   (run #10's confirmed flip: TAKE slot 23 @0:33, Track 1 / P1) as a RETURN
   test event: POST /actions pushLiveEvents → 200 {"data":{"created":1}},
   wire stamped 1 frame. The Lab's own Push button uses the identical
   mutation + fetch transport, so the wire covers it automatically.
4. Events page shows it, real snapshot — VERIFIED. DB row EV-2482:
   00:33, "P1 · Track 1", "Slot 23 · Dumbbell" (no weight), return, pending,
   +1, conf 0, img data:image/jpeg 400,279 chars, source
   "live lab · cam04cctv-v1 (browser) · test.webm". Page shows the real
   frame (alt "CAM 04 evidence frame for EV-2482 at 00:33"), no ByteTrack,
   no face match.
5. Dashboard KPIs update — VERIFIED. Before: 8 events / 1 pending /
   3 compliant returns. After push: 9 / 2 pending. After confirm:
   9 / 1 pending / 4 compliant returns; Audit Ledger 9 events with
   EV-2482 on top (Confirmed, +1).
6. LED board updates — VERIFIED at data level, with a display caveat.
   Confirm created member id 19 "P1 · Track 1" (1 pt, returns 1, rate
   100%, show_on_led=1). getState: rank 11 of 19 showOnLed members.
   The LED page renders the TOP 10 only (bundle: B.slice(1,3) +
   B.slice(3,10)), so a 1-pt member is correctly in the standings but
   not visibly rendered (rank 11). Not a bug — by design.

## Before / after (Events page snapshot)
- BEFORE (seed EV-2481, Alex M.): detail shows "Demo event — no video
  evidence" (empty box, no image), "Demo event — no track attribution",
  EQUIPMENT "Demo event — slot not recorded", duration "Not measured".
  DB: img='rack-closeup'/'gym-wide'/'rack-dark' stock keys, equip with
  invented weights ("Dumbbell 20 kg", "Plate 15 kg").
- AFTER (EV-2482): real CAM 04 frame at 00:33, "Slot 23 · Dumbbell",
  "P1 · Track 1", "0 min 12 s", "GRACE RULE 300 sec · Settings".
  Note: test.webm is a screencast of VLC playing the Nov-24 CAM 04 file,
  so the real frame shows the VLC window — that IS the video's content.

## Test data left in the console (flagged, not cleaned)
- EV-2482 (return, slot 23, +1, now CONFIRMED) + member id 19 "P1 · Track 1"
  (1 pt). Parameters are real Lab values (run #10 take) except kind/duration
  (RETURN / 12 s) chosen for the test — the Lab produced no scored event to
  push, so the push link was proven with these. Delete both rows if the user
  wants a clean ledger; the evidence screenshots below preserve the proof.

## Evidence (~/workspace/all-rack/verification/)
- events-evidence-wire.js (deployed copy)
- wire_test_frame.jpg — stamped frame (t=33s) captured by the stamp fn
- events_after_push2.png, events_detail_after_push2.png — EV-2482 + real frame
- event_seed_before.png — seed EV-2481 "no video evidence" placeholder
- dashboard_after_confirm2.png, dashboard_after_confirm3.png — KPIs 9 / 4
- events_after_confirm3.png, led_after_confirm3.png — LED top-10 (P1 rank 11)
- lab_run2_after.png — Lab page after run #16 (0 events)

## Open / not fixed
- Lab never emits a scored event from test.webm (16 runs, 0 scored): the
  Accept→Push click in the Lab UI remains unexercised. Needs either a
  longer video with an early take (take + 300s grace inside the video) or
  Lab carrying-confirmation stability work — both out of scope here.
- First Lab run died ~13:52 when CDP Chrome restarted (log shows a fresh
  "DevTools listening" 18:52); cause unknown, possibly the sibling worker.
- Machine load 16–25 on 4 cores during the run (native_infer.py ~76% CPU
  since 16:58 + two CDP renderers + main Chrome) slowed inference to
  ~6–17 s/video-second (run took ~37 min wall).
