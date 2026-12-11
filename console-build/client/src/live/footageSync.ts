/** Only use detections from the displayed presentation timestamp. */
export function matchingFootageFrame<T extends { t: number }>(
  rows: Array<{ frame: T }>, presentationTime: number, tolerance = 0.005,
): T | null {
  let left = 0;
  let right = rows.length;
  while (left < right) {
    const middle = (left + right) >>> 1;
    if (rows[middle]!.frame.t < presentationTime) left = middle + 1;
    else right = middle;
  }
  const candidates = [rows[left - 1]?.frame, rows[left]?.frame].filter((row): row is T => row !== undefined);
  const nearest = candidates.reduce<T | null>((best, row) => !best || Math.abs(row.t - presentationTime) < Math.abs(best.t - presentationTime) ? row : best, null);
  return nearest && Math.abs(nearest.t - presentationTime) <= tolerance ? nearest : null;
}

/** A missing or zero total is indeterminate, not almost complete. */
export function inferencePercent(done: number, total: number, framesComplete?: boolean): number | null {
  if (!Number.isFinite(total) || total <= 0) return null;
  return Math.min(framesComplete ? 100 : 99, Math.max(0, Math.round(done / total * 100)));
}
