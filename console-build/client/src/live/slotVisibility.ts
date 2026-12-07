// Compare the unmarked source to an operator-labelled image of this slot empty.
// No reference, a changed viewpoint, or an unreadable crop gives no empty evidence.
import type { SlotBox } from "./physicalSlots";

export type EmptyReferences = Record<string, number[]>;
const SIDE = 12;
export const referenceKey = (box: SlotBox) => box.join(",");

export function slotPatch(source: HTMLCanvasElement | HTMLVideoElement, box: SlotBox, canvas: HTMLCanvasElement) {
  const width = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const height = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!width || !height) return [];
  if (canvas.width !== SIDE || canvas.height !== SIDE) canvas.width = canvas.height = SIDE;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return [];
  g.drawImage(source, box[0]*width, box[1]*height, (box[2]-box[0])*width, (box[3]-box[1])*height, 0, 0, SIDE, SIDE);
  return Array.from(g.getImageData(0, 0, SIDE, SIDE).data).filter((_, i) => i % 4 !== 3);
}

export function readReferences(value: unknown, boxes: SlotBox[]): EmptyReferences {
  if (!value || typeof value !== "object") return {};
  const result: EmptyReferences = {};
  for (const box of boxes) {
    const key = referenceKey(box);
    const patch = (value as EmptyReferences)[key];
    if (Array.isArray(patch) && patch.length === SIDE*SIDE*3 && patch.every(v => Number.isInteger(v) && v >= 0 && v <= 255)) result[key] = patch;
  }
  return result;
}
