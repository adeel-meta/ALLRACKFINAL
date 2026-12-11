import type { LiveEvent } from "./pipeline";

export interface EvidenceWindow { start: number; end: number }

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
