/** Match nearby detections inside the analysed portion of the footage. */
export function matchingAnalysedFrame<T extends { t: number }>(
  rows: readonly (T | { frame: T })[], presentationTime: number, tolerance: number,
): T | null {
  const frameAt = (i: number) => {
    const row = rows[i];
    return row && "frame" in row ? row.frame : row;
  };
  const last = frameAt(rows.length - 1);
  // Allow a small difference between the browser and server presentation clocks.
  if (!last || presentationTime > last.t + 0.04) return null;
  let left = 0;
  let right = rows.length;
  while (left < right) {
    const middle = (left + right) >>> 1;
    if (frameAt(middle)!.t < presentationTime) left = middle + 1;
    else right = middle;
  }
  const before = frameAt(left - 1);
  const after = frameAt(left);
  const nearest = before && after
    ? (presentationTime - before.t <= after.t - presentationTime ? before : after)
    : (before ?? after);
  return nearest && Math.abs(nearest.t - presentationTime) <= tolerance ? nearest : null;
}

/** A missing or zero total is indeterminate, not almost complete. */
export function inferencePercent(done: number, total: number, framesComplete?: boolean): number | null {
  if (!Number.isFinite(total) || total <= 0) return null;
  return Math.min(framesComplete ? 100 : 99, Math.max(0, Math.round(done / total * 100)));
}
