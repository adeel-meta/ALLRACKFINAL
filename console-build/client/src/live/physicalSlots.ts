export type SlotBox = [number, number, number, number];
export type SlotState = "occupied" | "empty" | "unknown";
export const PHYSICAL_SLOT_COUNT = 32;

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

