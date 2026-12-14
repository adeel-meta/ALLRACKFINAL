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

/** Use the selected video for live pixels without a network round trip. */
export async function previewWithFallback<T>(signal: AbortSignal,
  local: () => Promise<T>, remote: () => Promise<T | null>,
): Promise<{ image: T; source: "server" | "local" } | { image: null; source: "marks" }> {
  signal.throwIfAborted();
  try {
    return { image: await local(), source: "local" };
  } catch (error) {
    if (signal.aborted) throw signal.reason ?? error;
  }
  signal.throwIfAborted();
  try {
    const image = await remote();
    if (image !== null) return { image, source: "server" };
  } catch (error) {
    if (signal.aborted) throw signal.reason ?? error;
  }
  return { image: null, source: "marks" };
}
