/** Copy analyzed pixels before the capture buffer is reused, then paint their marks.
 * This must stay synchronous: awaiting a second decoder can lose every update.
 */
export function presentCapturedFrame(
  target: HTMLCanvasElement,
  captured: HTMLCanvasElement,
  paintMarks: () => void,
): void {
  if (target.width !== captured.width) target.width = captured.width;
  if (target.height !== captured.height) target.height = captured.height;
  const context = target.getContext("2d");
  if (!context) throw new Error("Live preview canvas unavailable in this browser.");
  context.drawImage(captured, 0, 0);
  paintMarks();
}

export function previewPersonLabel(person: { trackId?: number | null }): string {
  return person.trackId == null ? "Person" : `Track ${person.trackId}`;
}
