import type { LiveEvent } from "./pipeline";

export interface EvidenceWindow { start: number; end: number }

export function canSaveEvent(event: LiveEvent): boolean {
  return event.confirmed && (event.kind === "TAKE" || event.kind === "RETURN" || event.kind === "MISSING");
}

