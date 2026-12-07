# Event video update correction

The 7 December SQLite ledger had 16 events and 11 empty clip references. The latest stored test2.webm run had three unmatched RETURN observations with zero points. Evaluation's save filter excluded all three because they were unscored. Events also retained its previous selection when newer records arrived.

## Changes

- Confirmed TAKE, RETURN and MISSING proposals can save video. An unmatched RETURN gets a 10-second placement excerpt with zero points and a review notice.
- Events follows the latest record until an operator selects one for review. Clip uploads invalidate the ledger immediately.
- Existing events have an Attach original video control. The original filename and recorded intervals are read from the saved batch. Legacy records use their stored clip interval. Reattaching footage uses the existing event ID.
- All new batches retain source metadata, including callers without a request ID.

## Verification

The client typecheck, local build and 24 client tests passed. A separate temporary ledger verified an unmatched placement with zero points, pending status and a saved clip. Video HEAD returned 200 and byte-range playback returned 206. The metadata action returned the legacy 116–122s interval correctly.

Five existing clips, EV-2487 through EV-2491, were restored from test-clips/test.webm using their recorded 116–122s intervals. The encoded first-second frame matched the original scene and source clock at 116.5s. Their type, status, proposed points and source labels matched the database backup. Member points sum to zero. The ledger now has 10 clip references and six missing clips belonging to test2.webm, EV-2492 through EV-2497.

The restored historical files contain review footage. Their event labels still require adjudication. Attach the original test2.webm to recover its six stored clips. The existing records have no source hash, so recovery checks the stored filename and uses operator selection of the original file.

The rebuilt frontend is main-rpbr6772.js. Browser playback and the running host service could not be checked because this execution environment cannot open localhost sockets. Restart through bash start-console.sh --restart and reload localhost:8000 to activate the updated server routes.
