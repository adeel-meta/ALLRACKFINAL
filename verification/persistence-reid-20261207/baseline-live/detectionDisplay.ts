import type { Det } from "./pipeline";
export interface DisplayDetection {
  det: Det;
  observedAt: number;
  stale: boolean;
}
type Entry = DisplayDetection & {
  raw: Det;
  stationary: boolean;
};
function overlap(a: Det, b: Det) {
  const area = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const union = (a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - area;
  return union > 0 ? area / union : 0;
}

/** Display-only continuity. Event and slot evidence always use fresh raw boxes. */
export class DetectionDisplay {
  private previous: Entry[] = [];
  update(detections: Det[], t: number, reused = false): DisplayDetection[] {
    const next: Entry[] = [];
    const used = new Set<Entry>();
    for (const det of reused ? [] : detections) {
      const match = this.previous.filter(entry => !used.has(entry) && entry.raw.cls === det.cls &&
        t - entry.observedAt <= 2 && overlap(entry.raw, det) >= 0.55).sort((a, b) => overlap(b.raw, det) - overlap(a.raw, det))[0];
      if (!match) {
        next.push({
          raw: det,
          det,
          observedAt: t,
          stale: false,
          stationary: false
        });
        continue;
      }
      used.add(match);
      const movement = Math.hypot(det.x0 + det.x1 - match.raw.x0 - match.raw.x1, det.y0 + det.y1 - match.raw.y0 - match.raw.y1) / 2;
      const size = Math.min(det.x1 - det.x0, det.y1 - det.y0);
      const stationary = movement <= size * 0.2;
      const blend = (now: number, before: number) => before + 0.4 * (now - before);
      const box = stationary ? {
        ...det,
        x0: blend(det.x0, match.det.x0),
        y0: blend(det.y0, match.det.y0),
        x1: blend(det.x1, match.det.x1),
        y1: blend(det.y1, match.det.y1)
      } : det;
      next.push({
        raw: det,
        det: box,
        observedAt: t,
        stale: false,
        stationary
      });
    }
    for (const entry of this.previous) {
      if (!used.has(entry) && entry.stationary && t - entry.observedAt <= 2 && !next.some(current => current.raw.cls === entry.raw.cls && overlap(current.raw, entry.raw) > 0.3)) {
        next.push({
          ...entry,
          stale: true
        });
      }
    }
    this.previous = next;
    return next.map(({ det, observedAt, stale }) => ({ det, observedAt, stale }));
  }
}
