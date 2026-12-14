export function previewPersonLabel(person: { trackId?: number | null }): string {
  return person.trackId == null ? "Person" : `Track ${person.trackId}`;
}
