import { trackColor, type FrameResult } from "./pipeline";

type Person = { trackId?: number | null; identity?: string | null };
type Labels = Record<number, string>;

// A finished report can resolve tracks whose early preview frames were pending.
function sessionIdentity(person: Person, labels?: Labels) {
  return (person.trackId == null ? undefined : labels?.[person.trackId]) ?? person.identity;
}

export function previewPersonLabel(person: Person, labels?: Labels): string {
  if (person.trackId == null) return "Person";
  const identity = sessionIdentity(person, labels);
  return identity === undefined ? `Track ${person.trackId}` : `${identity ?? "Pending"} · T${person.trackId}`;
}

export function previewPersonColor(person: Person, labels?: Labels): string {
  const identity = sessionIdentity(person, labels);
  if (identity) return trackColor(Number(identity.slice(1)));
  return person.trackId == null || identity === null ? "#f0a064" : trackColor(person.trackId);
}

export function carryingLabels(frame: FrameResult, labels?: Labels): string {
  return frame.carryingIds.map(trackId =>
    previewPersonLabel(frame.persons.find(p => p.trackId === trackId) ?? { trackId }, labels)
  ).join(", ");
}
