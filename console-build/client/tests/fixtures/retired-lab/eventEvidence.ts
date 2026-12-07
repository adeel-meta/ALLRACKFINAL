import type { LiveEvent } from "./pipeline";

export interface EvidenceWindow { start: number; end: number }

export function canSaveEvent(event: LiveEvent): boolean {
  return event.confirmed && (event.kind === "TAKE" || event.kind === "RETURN" || event.kind === "MISSING");
}

export function eventWindows(event: LiveEvent, events: LiveEvent[], duration: number, graceSeconds: number): EvidenceWindow[] {
  if (event.kind === "RETURN" && event.confirmed && event.takeId === null) {
    const time = event.carryTime ?? event.t;
    const start = Math.max(0, time - 5);
    const end = Math.min(duration, time + 5);
    if (!Number.isFinite(end) || end <= start) throw new Error("The placement is outside the source video.");
    return [{ start, end }];
  }
  const take = event.kind === "TAKE" ? event : events.find(row =>
    event.takeId != null && row.kind === "TAKE" && row.takeId === event.takeId);
  if (!take?.confirmed || !Number.isFinite(duration)) throw new Error("Missing pickup or source duration for event evidence.");
  const related = events.filter(row => row.takeId === take.takeId);
  const outcome = event.kind === "TAKE" ? related.find(row => row.kind === "RETURN") ?? related.find(row => row.kind === "MISSING") : event;
  const pickup = Math.max(0, take.carryTime ?? take.t);
  const windows: EvidenceWindow[] = [];
  const append = (start: number, end: number) => {
    start = Math.max(0, start);
    end = Math.min(end, duration);
    if (end <= start) return;
    const previous = windows.at(-1);
    if (previous && start <= previous.end) { previous.start = Math.min(previous.start, start); previous.end = Math.max(previous.end, end); }
    else windows.push({ start, end });
  };
  const returned = outcome?.kind === "RETURN" ? (outcome.carryTime ?? outcome.t) : undefined;
  append(pickup, Math.min(pickup + 10, returned ?? duration));
  if (returned !== undefined) append(Math.max(0, returned - 5), returned + 5);
  else {
    const expiry = outcome?.kind === "MISSING" ? outcome.t : take.t + graceSeconds;
    append(expiry, expiry + 10);
  }
  if (!windows.length) throw new Error("No source frames are available for this event.");
  return windows;
}
