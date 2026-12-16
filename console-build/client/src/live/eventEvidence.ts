import type { LiveEvent } from "./pipeline";

export interface EvidenceWindow { start: number; end: number }

export function isLiveProposal(event: { source: string }): boolean {
  return event.source.endsWith(" · Live evidence; run in progress");
}

/** Changes when a live preview is replaced by final evidence under the same filename. */
export function eventClipRevision(event: { clipStart?: number | null; clipEnd?: number | null; source: string },
  localRevision: number): string {
  return JSON.stringify([event.clipStart ?? null, event.clipEnd ?? null,
    isLiveProposal(event), localRevision]);
}

export function canSaveEvent(event: LiveEvent): boolean {
  return event.confirmed && (event.kind === "TAKE" || event.kind === "RETURN" || event.kind === "MISSING");
}

/** A proposal can enter the event save only with its actual source excerpt. */
export function hasEventEvidence(event: LiveEvent): boolean {
  return canSaveEvent(event) && Boolean(event.clip) && Boolean(event.windows?.length);
}


/** Review cues never enter the scored ledger; their optional clips are for inspection only. */
export function isReviewCue(event: LiveEvent): boolean {
  return event.kind === "INCONCLUSIVE" && !event.confirmed
    && (event.suggestedKind === "TAKE" || event.suggestedKind === "RETURN");
}

export function hasReviewClip(event: LiveEvent): boolean {
  return isReviewCue(event) && Boolean(event.clip);
}
