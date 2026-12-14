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

/** Prefer the server's exact decoded frame; recover from an expired or failed JPEG using the local source. */
export async function previewWithFallback<T>(signal: AbortSignal,
  remote: () => Promise<T | null>, local: () => Promise<T>,
): Promise<{ image: T; source: "server" | "local" }> {
  try {
    const image = await remote();
    if (image !== null) return { image, source: "server" };
  } catch (error) {
    if (signal.aborted) throw signal.reason ?? error;
  }
  signal.throwIfAborted();
  return { image: await local(), source: "local" };
}

/** Avoid waiting for a known-broken server preview on every video frame. */
export function previewRetryCooldown(now: () => number = () => performance.now(), delayMs = 5000) {
  let retryAt = 0;
  return {
    canTryServer: () => now() >= retryAt,
    serverFailed: () => { retryAt = now() + delayMs; },
    serverSucceeded: () => { retryAt = 0; },
    localFailed: () => { retryAt = 0; },
  };
}
