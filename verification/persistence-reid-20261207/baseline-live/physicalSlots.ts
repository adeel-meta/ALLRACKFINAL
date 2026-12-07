import type { Det } from "./pipeline";

export type SlotBox = [number, number, number, number];
export type SlotState = "occupied" | "empty" | "unknown";
export const PHYSICAL_SLOT_COUNT = 32;
const EMPTY_BUFFER_SECONDS = 10;

export function validSlotBoxes(value: unknown, complete = true): value is SlotBox[] {
  if (!Array.isArray(value) || (complete ? value.length !== PHYSICAL_SLOT_COUNT : value.length > PHYSICAL_SLOT_COUNT)) return false;
  if (!value.every((b) => Array.isArray(b) && b.length === 4 &&
    b.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1) &&
    b[0] < b[2] && b[1] < b[3])) return false;
  return value.every((box, i) => value.slice(0, i).every((other) => overlapArea(box, other) === 0));
}

export function scaleSlotBoxes(boxes: SlotBox[], w: number, h: number): SlotBox[] {
  return boxes.map(([x0, y0, x1, y1]) => [x0 * w, y0 * h, x1 * w, y1 * h]);
}

function overlapArea(a: SlotBox, b: SlotBox) {
  return Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
}

export function detectionBox(det: Det): SlotBox {
  return [det.x0, det.y0, det.x1, det.y1];
}

export function slotAt(det: Det, slots: SlotBox[]) {
  const x = (det.x0 + det.x1) / 2;
  const y = (det.y0 + det.y1) / 2;
  return slots.findIndex(([x0, y0, x1, y1]) => x >= x0 && x < x1 && y >= y0 && y < y1);
}

// Clip the polygon against the four sides of the physical cell.
export function overlapsZone(box: SlotBox, polygon: Array<[number, number]>) {
  let points = polygon;
  for (const [axis, edge, sign] of [[0, box[0], 1], [0, box[2], -1], [1, box[1], 1], [1, box[3], -1]] as const) {
    const clipped: Array<[number, number]> = [];
    points.forEach((b, i) => {
      const a = points[(i + points.length - 1) % points.length]!;
      const from = (a[axis] - edge) * sign, to = (b[axis] - edge) * sign;
      if ((from < 0) !== (to < 0)) {
        const f = from / (from - to);
        clipped.push([a[0] + f*(b[0]-a[0]), a[1] + f*(b[1]-a[1])]);
      }
      if (to >= 0) clipped.push(b);
    });
    points = clipped;
  }
  return Math.abs(points.reduce((area, a, i) => {
    const b = points[(i + 1) % points.length]!;
    return area + a[0]*b[1] - a[1]*b[0];
  }, 0)) > 1e-6;
}

export function observeSlots(slots: SlotBox[], equipment: Det[], people: SlotBox[], reused = false, visibleEmpty: readonly boolean[] = [], foreground: readonly SlotBox[] = []) {
  const matches = new Map<Det, number>();
  const states: SlotState[] = slots.map(() => "unknown");
  if (reused) return { states, matches };

  const choices: Array<Det | undefined> = slots.map(() => undefined);
  const ambiguous = new Set<number>();
  for (const det of equipment) {
    const index = slotAt(det, slots);
    if (index >= 0) {
      const current = choices[index];
      if (!current || current.conf < det.conf) choices[index] = det;
    }
    // A shifted detection bridging neighbouring cells leaves the
    // second cell ambiguous instead of manufacturing a vacancy there.
    slots.forEach((box, i) => {
      if (i === index) return;
      if (overlapArea(box, detectionBox(det)) >= 0.45 * (box[2] - box[0]) * (box[3] - box[1])) ambiguous.add(i);
    });
  }
  slots.forEach((box, i) => {
    if (foreground.some(object => overlapArea(box, object) > 0)) return;
    const match = choices[i];
    if (match) {
      matches.set(match, i);
      states[i] = "occupied";
      return;
    }
    if (visibleEmpty[i] && !ambiguous.has(i) && !people.some((person) => overlapArea(box, person) > 0)) states[i] = "empty";
  });
  return { states, matches };
}

export class SlotHistory {
  state: SlotState = "unknown";
  private candidate: { state: SlotState; start: number; last: number | null; seconds: number } | null = null;

  get pending() { return this.state !== "unknown" && this.candidate !== null; }

  update(raw: SlotState, t: number, hold: number, sampleStep: number) {
    if (raw === "unknown") {
      if (this.candidate?.state === "empty") this.candidate.last = null;
      else this.candidate = null;
      return null;
    }
    if (raw === this.state) { this.candidate = null; return null; }
    if (this.candidate?.state !== raw) {
      this.candidate = { state: raw, start: t, last: t, seconds: 0 };
      return null;
    }
    const previous = this.candidate.last;
    this.candidate.last = t;
    if (previous === null) return null;
    const delta = t - previous;
    if (delta <= 0 || delta > sampleStep * 1.5) {
      if (raw === "occupied") this.candidate = { state: raw, start: t, last: t, seconds: 0 };
      return null;
    }
    this.candidate.seconds += delta;
    const baseline = this.state === "unknown";
    const required = raw === "empty" ? Math.max(EMPTY_BUFFER_SECONDS, hold) : baseline ? 0 : hold;
    if (this.candidate.seconds + 1e-6 < required) return null;
    const change = { observedAt: this.candidate.start, state: raw, baseline };
    this.state = raw;
    this.candidate = null;
    return change;
  }
}

