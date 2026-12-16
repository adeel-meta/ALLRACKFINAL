import { expect, test } from "bun:test";
import { canSaveEvent, eventClipRevision, hasEventEvidence, hasReviewClip, isLiveProposal, isReviewCue } from "../src/live/eventEvidence";
import type { LiveEvent } from "../src/live/pipeline";

function cue(suggestedKind: "TAKE" | "RETURN", extra: Partial<LiveEvent> = {}): LiveEvent {
  return { t: 12, kind: "INCONCLUSIVE", suggestedKind, label: `Possible ${suggestedKind}`,
    from: 32, to: 32, slot: null, trackId: 4, takeId: null, durationSec: null,
    points: 0, scored: false, confirmed: false, carryTime: 12, note: "Review carrying evidence", ...extra };
}

test("event video revision changes when live evidence is finalized or its window changes", () => {
  const live = { clipStart: 1, clipEnd: 4, source: "Live Lab · Live evidence; run in progress" };
  expect(isLiveProposal(live)).toBe(true);
  expect(isLiveProposal({ source: live.source + ".webm · Source excerpts 00:01–00:04" })).toBe(false);
  expect(eventClipRevision(live, 0)).not.toBe(eventClipRevision({ ...live, source: "Live Lab · final" }, 0));
  expect(eventClipRevision(live, 0)).not.toBe(eventClipRevision({ ...live, clipEnd: 8 }, 0));
  expect(eventClipRevision(live, 0)).not.toBe(eventClipRevision(live, 1));
});

test("possible TAKE and RETURN clips remain reviewable without becoming ledger proposals", () => {
  const events = [cue("TAKE", { clip: "possible-take.mp4", windows: [{ start: 8, end: 16 }] }),
    cue("RETURN", { clip: "possible-return.mp4", windows: [{ start: 10, end: 18 }] })];
  expect(events.every(isReviewCue)).toBe(true);
  expect(events.some(hasReviewClip)).toBe(true);
  expect(events.filter(canSaveEvent)).toEqual([]);
  expect(events.reduce((sum, event) => sum + event.points, 0)).toBe(0);
});

test("a cue without a clip stays unconfirmed without retaining an unusable job", () => {
  const event = cue("TAKE");
  expect(isReviewCue(event)).toBe(true);
  expect(hasReviewClip(event)).toBe(false);
  expect(canSaveEvent(event)).toBe(false);
});

test("mixed runs keep review clips separate from confirmed event proposals", () => {
  const review = cue("RETURN", { clip: "review.mp4" });
  const confirmed = cue("TAKE", { kind: "TAKE", suggestedKind: undefined, confirmed: true, clip: "take.mp4" });
  const events = [confirmed, review];
  expect(events.filter(canSaveEvent)).toEqual([confirmed]);
  expect(events.filter(hasReviewClip)).toEqual([review]);
  expect(hasReviewClip(confirmed)).toBe(false);
});

test("generic inconclusive events are not mislabeled as possible actions", () => {
  const generic = cue("TAKE", { suggestedKind: undefined, clip: "diagnostic.mp4" });
  expect(isReviewCue(generic)).toBe(false);
  expect(hasReviewClip(generic)).toBe(false);
  expect(canSaveEvent(generic)).toBe(false);
});

test("only confirmed proposals with both a source clip and windows are eligible for saving", () => {
  const base = cue("TAKE", { kind: "TAKE", confirmed: true, suggestedKind: undefined });
  const complete = { ...base, clip: "event-0.mp4", windows: [{ start: 10, end: 14 }] };
  const missingClip = { ...base, windows: [{ start: 10, end: 14 }] };
  const missingWindows = { ...base, clip: "event-2.mp4" };
  const review = cue("RETURN", { clip: "event-3.mp4", windows: [{ start: 10, end: 14 }] });
  expect([complete, missingClip, missingWindows, review].filter(hasEventEvidence)).toEqual([complete]);
});
