import type { Det } from "./pipeline";
import { slotAt, type SlotBox, type SlotState } from "./physicalSlots";

type RackTrack = { anchor: Det; last: Det; seenAt: number; hits: number; confirmed: boolean };
function overlap(a: Det, b: Det) {
  const area = Math.max(0, Math.min(a.x1,b.x1)-Math.max(a.x0,b.x0)) *
    Math.max(0, Math.min(a.y1,b.y1)-Math.max(a.y0,b.y0));
  return area / Math.max(1, (a.x1-a.x0)*(a.y1-a.y0)+(b.x1-b.x0)*(b.y1-b.y0)-area);
}

/** Rack state only. Carrying always consumes the current detector observations. */
export class RackPersistence {
  private tracks: RackTrack[] = [];
  private latest: RackTrack[] = [];
  private stale: RackTrack[] = [];
  private samples = 0;
  private projection: boolean[] = [];
  private projectionPending: number[] = [];
  get ready() { return this.samples >= 3; }

  update(detections: Det[], t: number, step: number, reused = false) {
    const used = new Set<RackTrack>();
    this.latest = [];
    if (!reused) this.samples++;
    for (const det of reused ? [] : detections) {
      const match = this.tracks.filter(track => !used.has(track) && track.last.cls === det.cls &&
        t-track.seenAt <= 3*step && overlap(track.last,det) >= .5)
        .sort((a,b) => overlap(b.last,det)-overlap(a.last,det))[0];
      if (!match) {
        const track = { anchor:det, last:det, seenAt:t, hits:1, confirmed:false };
        this.tracks.push(track); used.add(track);
        continue;
      }
      used.add(match);
      const movement = Math.hypot(det.x0+det.x1-match.anchor.x0-match.anchor.x1,
        det.y0+det.y1-match.anchor.y0-match.anchor.y1)/2;
      const stationary = movement <= .25*Math.min(det.x1-det.x0,det.y1-det.y0);
      if (!stationary) { match.anchor=det; match.hits=0; match.confirmed=false; }
      else if (t-match.seenAt > step*1.5 && !match.confirmed) match.hits=0;
      match.anchor=det;
      match.last=det; match.seenAt=t; match.hits++;
      if (match.hits >= 3) match.confirmed=true;
      if (match.confirmed) this.latest.push(match);
    }
    this.tracks = this.tracks.filter(track => t-track.seenAt <= 3*step);
    this.stale = this.tracks.filter(track => track.confirmed && !this.latest.includes(track));
    return [...this.latest,...this.stale].map(track => track.anchor);
  }

  slotEvidence(raw: SlotState[], boxes: SlotBox[], immediate: Det[] = []) {
    const observed = new Set([...this.latest.map(track => track.anchor), ...immediate].map(det => slotAt(det,boxes)));
    const retained = new Set(this.stale.map(track => slotAt(track.anchor,boxes)));
    return raw.map((state,i): SlotState => {
      if (state === "occupied" && !observed.has(i)) return "unknown";
      if (state === "empty" && retained.has(i)) return "unknown";
      return state;
    });
  }

  /** Uncalibrated bins are diagnostics; require three fresh agreeing samples.
   * This does not alter their calibration or provide visible-empty evidence. */
  projectionEvidence(raw: boolean[]) {
    if (!this.projection.length) {
      this.projection = [...raw];
      this.projectionPending = raw.map(() => 0);
    }
    raw.forEach((present, i) => {
      if (present === this.projection[i]) this.projectionPending[i] = 0;
      else if (++this.projectionPending[i]! >= 3) {
        this.projection[i] = present;
        this.projectionPending[i] = 0;
      }
    });
    return [...this.projection];
  }
}
