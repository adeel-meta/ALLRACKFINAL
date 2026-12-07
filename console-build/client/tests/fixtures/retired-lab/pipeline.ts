import { RackPersistence } from "./rackPersistence";
import { CarryMotion, type CarryTransition } from "./carryMotion";
import { DetectionDisplay, type DisplayDetection } from "./detectionDisplay";
import { overlapsZone, observeSlots, scaleSlotBoxes, SlotHistory, validSlotBoxes, type SlotBox, type SlotState } from "./physicalSlots";

// Browser port of the reference Python pipeline:
//   scripts/analyze_segment.py + scripts/analyze_slots.py +
//   identity/scoring.py
//
// This is a PORT, not the identical tracker: Python uses YOLOv8n +
// BoT-SORT/ReID for persons, cam04cctv-v1 for the rack and dumbbell-v3
// for carrying. The browser runs cam04cctv-v1 (ONNX Runtime Web) for
// equipment, an optional COCO YOLO ONNX for persons, and the IoU (+ReID
// cosine, when the ReID model is loaded) tracker below. The STATE /
// EVENT / SCORE rules are mirrored exactly:
//   slot hold 10s (forgiving reset after 2 samples back) · carrying
//   confirmation within 5s of the slot starting to change ·
//   carry-hold 3s with 2-miss tolerance · grace 300s · MISSING −1 to
//   the TAKER when grace expires · RETURN +1 to WHOEVER re-racks it,
//   whenever it happens — no time limit, so one take can yield both
//   (the taker's −1 stands and a late return still scores the
//   returner) · unconfirmed / unattributed changes are INCONCLUSIVE,
//   never scored.
// Equipment is ONE pool for carrying: dumbbells and barbells count
// together — type and weight do not matter (user rule, 2026-11-30).
// A barbell near a person counts as that person carrying, the same
// way an in-person-box dumbbell does.
//
// EVENT SOURCE — PER-SLOT OCCUPANCY (analyze_slots.py, the fix for
// the total-count "swap" failure, verified in Python on test.webm:
// 6 confirmed events, slots 32→29→32, where total counting found 0):
// events no longer come from the total rack count. The total stays
// pinned when a dumbbell is taken because the model detects a
// different one in its place, so a take never moves it. Instead,
// each of the 32 calibrated slots on the MAIN rack rail is checked
// individually: dumbbell centres inside the main-rack polygon are
// projected onto the rail axis (native (1740,1420)→(2040,490),
// scaled to the video) to a scalar t, and a slot is OCCUPIED when a
// centre lands in its calibrated [lo, hi) interval. A dumbbell whose
// centre sits inside a tracked person's box is HELD, not racked, and
// never fills a slot — without that exclusion the taken dumbbell,
// still in the taker's hand at the rack, keeps its own slot occupied
// and no take registers (the pinning failure, one level down). A
// slot must stay empty/filled for the hold before the flip counts;
// a flip with a carrying START (emptying) or STOP (refilling) within
// the carry window is a confirmed TAKE/RETURN attributed to that
// track; a flip with no carrying change is UNCONFIRMED noise. The
// total-count series (detected / counted / smoothed / held) is still
// computed and shown — as diagnostics only.
//
// Identity merging (post-run): the tracker still splits one person
// into a new ID after a long occlusion — what the operator sees as
// a track "jumping" between people. Mirroring
// identity/reid_pipeline.py, each person track keeps a gallery of
// its 3 largest-box ReID embeddings; after the run, track pairs
// whose best cross-gallery cosine reaches 0.60 are unioned into
// ONE identity (P1, P2, … in first-appearance order). Events keep
// their raw track attribution; the identity is layered on top so
// the operator reads one person, not fragments. (In the Python
// test this took 39 raw tracks down to 15 identities.)
//
// Counting fix (operator diagnosis, 2026-11-30): the raw in-zone
// count SATURATES — when a dumbbell is picked up, the total does
// not drop, because the detector "finds another dumbbell in its
// place". Two replacement mechanisms, both named in
// analyze_segment.py's own clamp comment ("counts above full are
// false positives: a dumbbell held over the rack / a double
// detection"): (1) the taken dumbbell, held in the taker's hand in
// front of the rack, still sits inside the rack polygon, so it is
// counted as racked at the very moment it is taken; an item cannot
// be held and racked at once. (The count's held test is strict —
// ≥ 60% of the item's box inside the person's box — so a racked
// dumbbell merely behind a standing person, straddling their box
// edge, stays counted.) (2) A second, shifted box on a neighbouring
// dumbbell whose overlap with the true box is under the decoder's
// 0.45 NMS threshold survives as a phantom item. So the total runs
// on a COUNTED set: in-zone detections minus held-in-hand items
// (person mode) minus double boxes (in-zone pair overlap
// > 0.30 IoU — distinct neighbours on the rail abut, they do not
// overlap by a third). That counted total is DIAGNOSTICS ONLY now:
// carrying transitions drive events. Person overlap alone does not
// erase a visible rack detection. The count exclusions remain diagnostics.

export interface Det {
  x0: number; y0: number; x1: number; y1: number;
  conf: number;
  cls: string;
}

export interface FrameInput {
  visibleEmpty?: boolean[];
  t: number;
  reused?: boolean;
  /** All cam04cctv-v1 "dumbbell" detections, native video coords. */
  dumbbells: Det[];
  /** All cam04cctv-v1 "barbell" detections, native video coords.
   *  Barbells are the SAME equipment pool as dumbbells — the rack
   *  count, carrying and scoring never distinguish them. */
  barbellDets: Det[];
  /** Person detections (COCO YOLO), native coords. Empty in rack-only mode. */
  persons: Det[];
  personBetween?: Array<{ t: number; persons: Det[] }>;
  plates: number;
  plateDets?: Det[];
  barbells: number;
}

export interface TrackedPerson {
  trackId: number;
  box: [number, number, number, number];
  cx: number;
  cy: number;
  carrying: boolean;
  weak?: boolean;
}

export interface FrameResult {
  t: number;
  reused?: boolean;
  rackRaw: number;
  /** Equipment detected inside the rack zones BEFORE the rackFull
   *  clamp. This diagnostic can exceed rackFull. */
  rackDetected: number;
  /** The counted total, BEFORE the clamp: in-zone detections minus
   *  held-in-hand items (≥ 60% of the item's box inside a tracked
   *  person's box — in a hand, not on the rack) and minus double
   *  boxes (> 0.30 IoU with a stronger in-zone box). Equals
   *  rackDetected when nothing was excluded. Diagnostics only. */
  rackCounted: number;
  rackPersistentCount?: number;
  rackSmooth: number;
  rackHeld: number;
  /** Confirmed occupied slots after the visibility hold. */
  slotsOccupied: number;
  /** Confirmed per-slot state: true = OCCUPIED, false = EMPTY. */
  slotStates: boolean[];
  slotObservations?: SlotState[];
  /** Per-slot pending flip: the raw occupancy currently disagrees
   *  with the confirmed state and the hold is running (the slot
   *  strip paints these amber). */
  slotPending: boolean[];
  dumbbells: Det[];
  barbellDets: Det[];
  /** dumbbells + barbellDets — the single equipment pool the rack
   *  count and carrying are computed from. */
  equipment: Det[];
  displayEquipment?: DisplayDetection[];
  persons: TrackedPerson[];
  carryingIds: number[];
  carrierMode: "person" | "dumbbell";
}

export interface LiveEvent {
  clip?: string;
  windows?: Array<{ start: number; end: number }>;
  t: number;
  confirmedAt?: number;
  evidence?: "carrying" | "carrying-and-slot-crossing";
  holderTrackId?: number | null;
  pickupGroup?: number;
  kind: "TAKE" | "RETURN" | "MISSING" | "PENDING" | "UNCONFIRMED" | "INCONCLUSIVE";
  label: string;
  /** Occupancy around the event, retained as a diagnostic. */
  from: number;
  to: number;
  /** Physical slot index (0–31), or null when unknown. */
  slot: number | null;
  trackId: number | null;
  /** Identity ("P1", "P2", …) this event's track was merged into
   *  by the post-run ReID merge; null when the track got no
   *  identity. Assigned after the run, never used by scoring. */
  identity?: string | null;
  takeId: number | null;
  durationSec: number | null;
  points: number;
  scored: boolean;
  confirmed: boolean;
  note: string;
  carryTime: number | null;
}

export interface TrackSummary {
  trackId: number;
  frames: number;
  firstT: number;
  lastT: number;
  carryingFrames: number;
  score: number;
  mirrorExcluded: number;
}

/**
 * One person after the post-run ReID merge: one or more raw
 * tracker IDs joined into a single identity (mirrors the identity
 * records reid_pipeline.py writes).
 */
export interface IdentitySummary {
  /** "P1", "P2", … in first-appearance order. */
  identity: string;
  /** Raw tracker IDs merged into this person, ascending. */
  trackIds: number[];
  frames: number;
  firstT: number;
  lastT: number;
  carryingFrames: number;
  /** Sum of the member tracks' scores. */
  score: number;
  /** Strongest cross-gallery cosine inside the group; null for a
   *  single-track identity (nothing was merged into it). */
  bestCosine: number | null;
}

/** Rack and mirror polygons in native CAM 04 pixels (2560×1440). */
export interface MachineZone { name: string; type: "bench" | "machine"; points: Array<[number, number]> }
export interface LabZones {
  machines?: MachineZone[];
  rackMain: Array<[number, number]>;
  rackCenter: Array<[number, number]>;
  mirror: Array<[number, number]>;
}

export interface PipelineParams {
  rackFull: number;
  holdSeconds: number;
  graceSeconds: number;
  carryWindowSeconds: number;
  carryHoldSeconds: number;
  sampleFps: number;
  ptsPlus: number;
  ptsMinus: number;
}

export const DEFAULT_PARAMS: PipelineParams = {
  rackFull: 32,
  holdSeconds: 10,
  graceSeconds: 300,
  carryWindowSeconds: 5,
  carryHoldSeconds: 3,
  sampleFps: 2,
  ptsPlus: 1,
  ptsMinus: -1,
};

// Post-hoc ReID identity merge — the exact rule from
// identity/reid_pipeline.py (the run that took 39 raw tracks to
// 15 identities): per-track gallery of the 3 largest-box
// embeddings, pair score = best cross-gallery cosine, union-find
// at 0.60, identities named in first-appearance order.
export const REID_MERGE_THRESHOLD = 0.6;
export const REID_GALLERY_MAX = 3;
/** A lone track needs at least this many sampled frames to count
 *  as an identity on its own (reid_pipeline.py MIN_FRAMES);
 *  merged groups are kept at any length. */
export const IDENTITY_MIN_FRAMES = 20;

// Native CAM 04 geometry (2560×1440) — copied from analyze_segment.py.
export const NATIVE_W = 2560;
export const NATIVE_H = 1440;
export const RACK_MAIN: Array<[number, number]> = [[1870, 380], [2100, 370], [1950, 1440], [1570, 1440]];
export const RACK_CENTER: Array<[number, number]> = [[850, 1110], [880, 670], [1280, 660], [1310, 1110]];
export const RACK_CENTER_PT: [number, number] = [1700, 900];
export const MIRROR_POLY: Array<[number, number]> = [[0, 252], [397, 252], [397, 662], [0, 662]];

// Per-slot rail calibration — from analyze_slots.py /
// calibrate_slots.py (calibrated on the full-rack frame of the
// test video, 2026-11-30). The rail axis runs along the main
// dumbbell rack in native 2560×1440 coords; slot boundaries are in
// projected t (resolution-independent — only the axis endpoints
// scale with the video size).
export const RAIL_START: [number, number] = [1740, 1420];
export const RAIL_END: [number, number] = [2040, 490];
export const SLOT_BOUNDS: Array<[number, number]> = [
  [0.0000, 0.0896], [0.0896, 0.1413], [0.1413, 0.1902], [0.1902, 0.2310],
  [0.2310, 0.2678], [0.2678, 0.4552], [0.4552, 0.6399], [0.6399, 0.6696],
  [0.6696, 0.6924], [0.6924, 0.7165], [0.7165, 0.7296], [0.7296, 0.7383],
  [0.7383, 0.7467], [0.7467, 0.7550], [0.7550, 0.7638], [0.7638, 0.7713],
  [0.7713, 0.7807], [0.7807, 0.7876], [0.7876, 0.7950], [0.7950, 0.8031],
  [0.8031, 0.8098], [0.8098, 0.8174], [0.8174, 0.8255], [0.8255, 0.8335],
  [0.8335, 0.8462], [0.8462, 0.8597], [0.8597, 0.8739], [0.8739, 0.8865],
  [0.8865, 0.8985], [0.8985, 0.9097], [0.9097, 0.9192], [0.9192, 1.0000],
];
export const SLOT_COUNT = SLOT_BOUNDS.length;

/** Project a point onto the rail axis → t (0 = near end, 1 = far
 *  end), exactly analyze_slots.py's project_to_rail. */
export function projectToRail(
  cx: number, cy: number,
  start: [number, number], end: [number, number],
): number {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const denom = dx * dx + dy * dy;
  if (denom === 0) return 0;
  return ((cx - start[0]) * dx + (cy - start[1]) * dy) / denom;
}

/** The slot whose [lo, hi) interval holds t, or null outside all
 *  slots (mirrors analyze_slots.py's slot_of). */
export function slotIndexOf(t: number): number | null {
  for (let i = 0; i < SLOT_BOUNDS.length; i++) {
    const b = SLOT_BOUNDS[i];
    if (b && t >= b[0] && t < b[1]) return i;
  }
  return null;
}

function zonePoly(custom: Array<[number, number]> | undefined, fallback: Array<[number, number]>): Array<[number, number]> {
  return custom && custom.length >= 3 ? custom : fallback;
}

/** Occupancy comes from visible dumbbells on the rail. A person box
 * overlapping a rail detection cannot prove that the dumbbell moved. */
export function computeSlotOccupancy(
  dumbbells: Det[],
  vw: number, vh: number,
  zones?: LabZones,
): boolean[] {
  const main = scalePoly(zonePoly(zones?.rackMain, RACK_MAIN), vw, vh);
  const sx = vw / NATIVE_W;
  const sy = vh / NATIVE_H;
  const rs: [number, number] = [RAIL_START[0] * sx, RAIL_START[1] * sy];
  const re: [number, number] = [RAIL_END[0] * sx, RAIL_END[1] * sy];
  const occ = new Array<boolean>(SLOT_COUNT).fill(false);
  for (const d of dumbbells) {
    const cx = (d.x0 + d.x1) / 2;
    const cy = (d.y0 + d.y1) / 2;
    if (!pointInPolygon(cx, cy, main)) continue;
    const si = slotIndexOf(projectToRail(cx, cy, rs, re));
    if (si !== null) occ[si] = true;
  }
  return occ;
}

export function scalePoly(poly: Array<[number, number]>, vw: number, vh: number): Array<[number, number]> {
  const sx = vw / NATIVE_W;
  const sy = vh / NATIVE_H;
  return poly.map(([x, y]) => [x * sx, y * sy] as [number, number]);
}

export function pointInPolygon(x: number, y: number, poly: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (!a || !b) continue;
    const [xi, yi] = a;
    const [xj, yj] = b;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function iou(a: [number, number, number, number], b: [number, number, number, number]): number {
  const x0 = Math.max(a[0], b[0]);
  const y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[2], b[2]);
  const y1 = Math.min(a[3], b[3]);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  const areaA = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]);
  const areaB = Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  const union = areaA + areaB - inter;
  return union > 0 ? inter / union : 0;
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) dot += (a[i] ?? 0) * (b[i] ?? 0);
  return dot;
}

/**
 * True cosine similarity (normalised) — the merge threshold is
 * defined against this, exactly as in reid_pipeline.py
 * (`np.dot(a, b) / (|a| · |b|)`). The tracker's `cosine` above is
 * a raw dot product and assumes the ReID model already returns
 * normalised embeddings; the merge does not assume that.
 */
export function cosineSim(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

interface TrackState {
  id: number;
  box: [number, number, number, number];
  lastT: number;
  hits: number;
  embedding: Float32Array | null;
  missed: number;
}

/**
 * Greedy IoU tracker with optional ReID cosine re-matching.
 * Mirrors BoT-SORT's job (persistent IDs across short occlusions)
 * without claiming to be BoT-SORT.
 */
export class IouTracker {
  private tracks = new Map<number, TrackState>();
  private nextId = 1;
  constructor(private maxAgeSec: number, private useReid: boolean) {}

  update(
    dets: Det[],
    embeddings: Array<Float32Array | null>,
    t: number,
  ): Array<{ det: Det; trackId: number; emb: Float32Array | null }> {
    // Expire stale tracks.
    for (const [id, tr] of this.tracks) {
      if (t - tr.lastT > this.maxAgeSec) this.tracks.delete(id);
    }
    const live = [...this.tracks.values()];
    const used = new Set<number>();
    const out: Array<{ det: Det; trackId: number; emb: Float32Array | null }> = [];
    // Score every (det, track) pair, assign best-first.
    const pairs: Array<{ di: number; tr: TrackState; score: number }> = [];
    dets.forEach((d, di) => {
      const box: [number, number, number, number] = [d.x0, d.y0, d.x1, d.y1];
      for (const tr of live) {
        const overlap = iou(box, tr.box);
        let score = overlap;
        const emb = embeddings[di];
        if (this.useReid && emb && tr.embedding) {
          const cos = cosine(emb, tr.embedding);
          // ReID can rescue a low-IoU reappearance after occlusion.
          score = Math.max(overlap, overlap * 0.5 + Math.max(0, cos) * 0.6);
          if (cos > 0.72 && overlap > 0.05) score = Math.max(score, 0.45);
        }
        if (score > 0.22) pairs.push({ di, tr, score });
      }
    });
    pairs.sort((a, b) => b.score - a.score);
    const detAssigned = new Map<number, number>();
    for (const p of pairs) {
      if (detAssigned.has(p.di) || used.has(p.tr.id)) continue;
      detAssigned.set(p.di, p.tr.id);
      used.add(p.tr.id);
    }
    dets.forEach((d, di) => {
      const box: [number, number, number, number] = [d.x0, d.y0, d.x1, d.y1];
      const emb = embeddings[di] ?? null;
      const existing = detAssigned.get(di);
      if (existing !== undefined) {
        const tr = this.tracks.get(existing);
        if (tr) {
          tr.box = box;
          tr.lastT = t;
          tr.hits += 1;
          tr.missed = 0;
          if (emb) tr.embedding = emb;
        }
        out.push({ det: d, trackId: existing, emb });
      } else {
        const id = this.nextId++;
        this.tracks.set(id, { id, box, lastT: t, hits: 1, embedding: emb, missed: 0 });
        out.push({ det: d, trackId: id, emb });
      }
    });
    return out;
  }
}

type PersonMatch = { det: Det; trackId: number; emb: Float32Array | null; strong: boolean; confirmed: boolean };
type PersonTrack = {
  id: number; box: SlotBox; t: number; dx: number; dy: number; hits: number;
  emb: Float32Array | null; missed: boolean;
  gallery: Array<{ emb: Float32Array; area: number }>;
};
const PERSON_RETENTION_SECONDS = 30;

export class PersonTracker {
  private tracks = new Map<number, PersonTrack>();
  private nextId = 1;

  constructor(private confidence: number, private sampleStep = 1) {}

  update(dets: Det[], embeddings: Array<Float32Array | null>, t: number): PersonMatch[] {
    for (const [id, track] of this.tracks) {
      if (t - track.t > (track.hits < 2 ? 2 : PERSON_RETENTION_SECONDS)) this.tracks.delete(id);
    }
    const pairs: Array<{ index: number; track: PersonTrack; score: number; appearance: boolean }> = [];
    const boxes: SlotBox[] = dets.map((d) => [d.x0, d.y0, d.x1, d.y1]);
    boxes.forEach((box, index) => {
      const strong = dets[index]!.conf >= this.confidence;
      for (const track of this.tracks.values()) {
        const dt = t - track.t;
        const shift = Math.min(dt, 1.5);
        const px = track.dx * shift, py = track.dy * shift;
        const predicted: SlotBox = [track.box[0] + px, track.box[1] + py, track.box[2] + px, track.box[3] + py];
        const overlap = Math.max(iou(box, predicted), iou(box, track.box) * 0.9);
        const scale = Math.max(1, Math.min(box[3] - box[1], track.box[3] - track.box[1]));
        const distance = Math.hypot(box[0] + box[2] - predicted[0] - predicted[2],
          box[1] + box[3] - predicted[1] - predicted[3]) / (2 * scale);
        const ratio = Math.max(box[3] - box[1], track.box[3] - track.box[1]) / scale;
        const emb = embeddings[index];
        const sim = strong && emb && track.gallery.length
          ? Math.max(...track.gallery.map(view => cosineSim(emb, view.emb))) : null;
        const recovering = track.missed || dt > this.sampleStep * 1.5;
        if (recovering) {
          if (strong && track.hits >= 2 && sim !== null && sim >= REID_MERGE_THRESHOLD) {
            pairs.push({ index, track, score: sim + 0.25 * overlap, appearance: true });
          }
          continue;
        }
        if (ratio > 2 || (sim !== null && sim < 0.35 && overlap < 0.65)) continue;
        if (dt <= (strong ? 6 : 2) && (overlap >= (strong ? 0.20 : 0.35) || (strong && dt <= 2 && distance < 0.24))) {
          pairs.push({ index, track, score: 1 + overlap + 0.25 * Math.max(0, sim ?? 0) - 0.1 * distance, appearance: false });
        }
      }
    });

    const assigned = new Map<number, PersonTrack>();
    const used = new Set<number>();
    for (const pair of pairs.sort((a, b) => b.score - a.score)) {
      const { index, track, appearance, score } = pair;
      if (assigned.has(index) || used.has(track.id)) continue;
      if (appearance && pairs.some((other) => other !== pair &&
        // Another person's motion match cannot make an ambiguous appearance
        // recovery safe: the retained ID may actually belong to that box.
        ((other.track === track && other.index !== index) ||
          (other.index === index && !used.has(other.track.id))) && other.score > score - 0.07)) continue;
      assigned.set(index, track);
      used.add(track.id);
    }
    // A crossing can produce a third box enclosing two people who already
    // have their own detections. It supplies no evidence of a new arrival.
    const assignedBoxes = [...assigned.keys()].filter(i => dets[i]!.conf < this.confidence).map(i => boxes[i]!);
    const output = dets.flatMap((det, index): PersonMatch[] => {
      const box = boxes[index]!;
      const strong = det.conf >= this.confidence;
      const emb = strong ? embeddings[index] ?? null : null;
      let track = assigned.get(index);
      if (track) {
        const dt = t - track.t;
        if (dt > 0 && dt <= 2) {
          track.dx = 0.5 * track.dx + 0.25 * (box[0] + box[2] - track.box[0] - track.box[2]) / dt;
          track.dy = 0.5 * track.dy + 0.25 * (box[1] + box[3] - track.box[1] - track.box[3]) / dt;
        } else { track.dx = 0; track.dy = 0; }
        track.box = box;
        track.t = t;
        track.missed = false;
        if (strong) track.hits++;
        if (emb) {
          track.emb = emb;
          track.gallery.push({ emb, area: (box[2]-box[0])*(box[3]-box[1]) });
          track.gallery.sort((a,b) => b.area-a.area);
          track.gallery.length = Math.min(track.gallery.length, REID_GALLERY_MAX);
        }
      } else {
        if (!strong) return [];
        const covered = assignedBoxes.filter(other => {
          const x = (other[0] + other[2]) / 2, y = (other[1] + other[3]) / 2;
          return x > box[0] && x < box[2] && y > box[1] && y < box[3] &&
            iou(box, other) > 0.25;
        });
        if (covered.length >= 2) return [];
        track = { id: this.nextId++, box, t, dx: 0, dy: 0, hits: 1, emb, missed: false,
          gallery: emb ? [{ emb, area: (box[2]-box[0])*(box[3]-box[1]) }] : [] };
        this.tracks.set(track.id, track);
      }
      return [{ det, trackId: track.id, emb, strong, confirmed: track.hits >= 2 }];
    });
    const visible = new Set(output.map(person => person.trackId));
    for (const track of this.tracks.values()) if (!visible.has(track.id)) track.missed = true;
    return output;
  }
}

function median(vals: number[]): number {
  // int(np.median(...)) in Python: odd window takes the middle value;
  // even window averages the middle pair and int() truncates.
  const s = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  if (s.length === 0) return 0;
  return s.length % 2 === 1 ? (s[mid] ?? 0) : Math.trunc(((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2);
}

export interface RunDiagnostics {
  samples: number;
  /** Pre-clamp detected count range across the run. */
  minDetected: number;
  maxDetected: number;
  /** Samples whose pre-clamp count exceeded rackFull — while the
   *  count is at/above full the clamped level cannot move. */
  overFullFrames: number;
  /** Level changes in the pre-clamp series (vs rawTransitions,
   *  which counts changes after the clamp). */
  detectedTransitions: number;
  /** Detections excluded from the count across the run because
   *  their centre sat inside a tracked person's box — held in a
   *  hand over the rack, not racked (counting fix). */
  heldExcluded: number;
  /** In-zone detections dropped from the count across the run as
   *  double boxes (> 0.30 IoU with a stronger in-zone box). */
  dupesDropped: number;
  /** Range of the COUNTED series (post-exclusion, pre-clamp) —
   *  the total-count series shown on the timeline (diagnostics). */
  minCounted: number;
  maxCounted: number;
  /** Most frequent pre-clamp detected count — the level the
   *  detector reports when the rack is in its usual (fullest)
   *  state; the honest calibration target for Rack capacity when
   *  it sits above the operator's setting. */
  detectedMode: number;
  /** Debounced carrying transitions seen anywhere in the run. */
  carryStarts: number;
  carryStops: number;
  carrierMode: "person" | "dumbbell";
  /** Raw person tracks the tracker produced (person mode). */
  trackCount: number;
  /** Identities after the post-run ReID merge. */
  identityCount: number;
  /** Identities formed from more than one raw track. */
  mergedGroups: number;
  /** Confirmed occupied-slot range across the run (of 32). */
  minSlots: number;
  maxSlots: number;
  /** Confirmed occupied slots on the first / last sampled frame. */
  startSlots: number;
  endSlots: number;
  /** Slot flips that survived the per-slot hold (= heldTransitions). */
  slotFlips: number;
}

export interface PipelineOutput {
  width?: number; height?: number; duration?: number; elapsedSeconds?: number; skipped?: number;
  physicalSlots?: SlotBox[];
  frames: FrameResult[];
  events: LiveEvent[];
  tracks: TrackSummary[];
  /** Post-run ReID identity merge (person mode; empty when no
   *  track produced a usable identity). */
  identities: IdentitySummary[];
  /** Raw track id → identity label ("P1") for tracks that belong
   *  to an identity; tracks absent here got no identity. */
  trackIdentity: Record<number, string>;
  log: string[];
  scoredPlus: number;
  scoredMinus: number;
  pendingCount: number;
  unconfirmedCount: number;
  inconclusiveCount: number;
  netPoints: number;
  rawTransitions: number;
  heldTransitions: number;
  diagnostics: RunDiagnostics;
}

/**
 * Runs the full mirrored pipeline over browser detections.
 * `videoW/videoH` are the uploaded video's native pixel size; the
 * CAM 04 polygons are scaled from 2560×1440 into that space.
 * `personEmbeddings` (optional, per frame per person-det) come from
 * the ReID model; pass nulls when ReID is not loaded.
 */
export function runBrowserPipeline(
  inputs: FrameInput[],
  embeddings: Array<Array<Float32Array | null>> | null,
  videoW: number,
  videoH: number,
  p: PipelineParams,
  zones?: LabZones,
  options: { slotBoxes?: SlotBox[]; personConfidence?: number } = {},
): PipelineOutput {
  const log: string[] = [];
  const rackMain = scalePoly(zonePoly(zones?.rackMain, RACK_MAIN), videoW, videoH);
  const rackCenter = scalePoly(zonePoly(zones?.rackCenter, RACK_CENTER), videoW, videoH);
  const mirror = scalePoly(zonePoly(zones?.mirror, MIRROR_POLY), videoW, videoH);
  const machines = (zones?.machines ?? []).filter(zone => zone.points.length >= 3).map(zone => scalePoly(zone.points, videoW, videoH));
  const onMachine = (x: number, y: number) => machines.some(poly => pointInPolygon(x, y, poly));
  const inRack = (cx: number, cy: number) => pointInPolygon(cx, cy, rackMain) || pointInPolygon(cx, cy, rackCenter);
  const inMirror = (cx: number, cy: number) => pointInPolygon(cx, cy, mirror);

  const hasPersons = inputs.some((f) => f.persons.length > 0);
  const carrierMode: "person" | "dumbbell" = hasPersons ? "person" : "dumbbell";
  const personConfidence = options.personConfidence ?? 0.4;
  const personTracker = new PersonTracker(personConfidence, 1/p.sampleFps);
  const calibrated = validSlotBoxes(options.slotBoxes) ? options.slotBoxes : undefined;
  const physicalBoxes = calibrated ? scaleSlotBoxes(calibrated, videoW, videoH) : [];
  const machineBehind = physicalBoxes.map(box => machines.some(poly => overlapsZone(box, poly)));
  const slotHistory = physicalBoxes.map(() => new SlotHistory());
  const equipmentDisplay = new DetectionDisplay();
  const rackPersistence = new RackPersistence();
  // One tracker for the whole equipment pool (dumbbells + barbells).
  const equipmentTracker = new IouTracker(4, false);
  const carryHoldFrames = Math.max(1, Math.round(p.carryHoldSeconds * p.sampleFps));
  const motion = new CarryMotion(rackMain, 1 / p.sampleFps, carryHoldFrames, videoW / NATIVE_W, p.carryWindowSeconds, onMachine);
  const visiblePeople = new Map<number, number>();
  const flips: Array<{ slot: number; at: number; confirmedAt: number; from: number; to: number; kind: "TAKE" | "RETURN" }> = [];
  const lastPhysicalRaw = physicalBoxes.map<SlotState>(() => "unknown");

  const rackHist: number[] = [];
  let level: number | null = null;
  let hold = 0;
  let holdReset = 0;

  // Projection bins retain the legacy count for review. Physical slots
  // establish their baseline only from visible observations.
  const slotState = new Array<boolean>(SLOT_COUNT).fill(!calibrated);
  const slotPending = new Array<number>(SLOT_COUNT).fill(0);
  const slotAgree = new Array<number>(SLOT_COUNT).fill(0);
  const slotHoldFrames = Math.max(1, Math.round(p.holdSeconds * p.sampleFps));
  let slotsOccupied = calibrated ? 0 : SLOT_COUNT;
  let prevSlotRaw: boolean[] | null = null;
  let minSlots = SLOT_COUNT;
  let maxSlots = slotsOccupied;
  let startSlots = SLOT_COUNT;

  const frames: FrameResult[] = [];
  const events: LiveEvent[] = [];
  const trackStats = new Map<number, TrackSummary>();
  const seenTogether = new Map<number, Set<number>>();
  const mergePairKey = (a: number, b: number) => a < b ? `${a}:${b}` : `${b}:${a}`;
  // Per-track ReID galleries for the post-run identity merge:
  // each track's embeddings from its LARGEST person boxes (the
  // clearest views), capped at REID_GALLERY_MAX — the gallery
  // reid_pipeline.py builds before merging.
  const galleries = new Map<number, Array<{ emb: Float32Array; area: number }>>();
  const ledgers = new Map<number, { score: number; keys: Set<string> }>();
  interface PendingTake { event: LiveEvent; t: number; trackId: number; takeId: number; itemId: number; slot: number | null; missed: boolean }
  let pendingTakes: PendingTake[] = [];
  /** Keep expired takes eligible for a later attributable return. */
  const expiredTakes: PendingTake[] = [];
  let takeSeq = 0;
  let scoredPlus = 0;
  let scoredMinus = 0;
  let heldTransitions = 0;
  let rawTransitions = 0;
  // Detection-funnel diagnostics (pre-clamp signal + carrying totals).
  let overFullFrames = 0;
  let maxDetected = 0;
  let minDetected: number | null = null;
  let detectedTransitions = 0;
  let prevDetected: number | null = null;
  // Counting-fix diagnostics: what the counted set excluded, and
  // the counted series' own range (the timeline's total line).
  let heldExcludedTotal = 0;
  let dupesDroppedTotal = 0;
  let maxCounted = 0;
  let minCounted: number | null = null;
  const detectedFreq = new Map<number, number>();

  const ledgerFor = (tid: number) => {
    let l = ledgers.get(tid);
    if (!l) { l = { score: 0, keys: new Set() }; ledgers.set(tid, l); }
    return l;
  };
  const applyScore = (kind: "RETURN" | "MISSING", tid: number | null, takeId: number, slot: number | null): boolean => {
    if (tid === null) return false;
    const led = ledgerFor(tid);
    // Dedup key is (slot, take, KIND) — mirrors scoring.py: one take
    // can yield BOTH a MISSING (−1 to the taker at grace expiry) and
    // a later RETURN (+1 to whoever re-racks it) — but never the
    // same kind twice.
    const key = `${kind}:slot${slot}:${takeId}`;
    if (led.keys.has(key)) return false;
    led.keys.add(key);
    led.score += kind === "RETURN" ? p.ptsPlus : p.ptsMinus;
    const st = trackStats.get(tid);
    if (st) st.score = led.score;
    return true;
  };
  const slotText = (slot: number | null) => slot === null ? "slot unknown" : `slot ${slot + 1}`;
  const expireGrace = (nowT: number) => {
    // A take whose grace expires scores MISSING (−1 to the taker)
    // and moves to the expired list: a later refill of the SAME
    // slot still scores +1 to whoever re-racks it — returns have
    // no time limit (mirrors analyze_slots.py's expired_takes).
    const still: PendingTake[] = [];
    for (const tk of pendingTakes) {
      if (nowT - tk.t >= p.graceSeconds) {
        tk.missed = true;
        tk.event.holderTrackId = null;
        expiredTakes.push(tk);
        if (applyScore("MISSING", tk.trackId, tk.takeId, tk.slot)) scoredMinus += 1;
        events.push({
          ...tk.event, t: tk.t + p.graceSeconds, confirmedAt: undefined, kind: "MISSING",
          label: `Not returned — ${slotText(tk.slot)} · grace expired`, durationSec: p.graceSeconds,
          points: p.ptsMinus, scored: true,
          note: `Take #${tk.takeId} by Track ${tk.trackId} reached the ${p.graceSeconds}s grace period. The take remains eligible for a late return.`,
        });
      } else {
        still.push(tk);
      }
    }
    pendingTakes = still;
  };

  log.push(`Rack pickups and returns come from carrying transitions. ${p.holdSeconds}s slot hold · ${p.graceSeconds}s grace.`);
  if (!calibrated) log.push("Physical slot calibration is unavailable. Confirmed events can have an unknown slot.");
  log.push(`Mirror exclusion ON: person centres inside the left-wall mirror polygon (0,252)–(397,662) @2560×1440 are dropped.`);

  const recordPeers = (people: PersonMatch[]) => {
    const strong = people.filter(person => person.strong);
    for (const person of strong) {
      let peers = seenTogether.get(person.trackId);
      if (!peers) { peers = new Set(); seenTogether.set(person.trackId, peers); }
      for (const other of strong) if (person !== other) peers.add(other.trackId);
    }
  };

  inputs.forEach((fin, fi) => {
    const t = fin.t;
    // --- persons: mirror exclusion, then tracking ---
    let mirrorDropped = 0;
    const personDets: Det[] = [];
    const personEmbs: Array<Float32Array | null> = [];
    fin.persons.forEach((d, di) => {
      const cx = (d.x0 + d.x1) / 2;
      const cy = (d.y0 + d.y1) / 2;
      if (inMirror(cx, cy)) { mirrorDropped += 1; return; }
      personDets.push(d);
      // Keep the embedding that belongs to THIS detection: the
      // embeddings array is indexed by the UNfiltered detection
      // list, so filtering the detections first and indexing the
      // embeddings afterwards would shift every later embedding
      // onto the wrong person whenever the mirror drops one —
      // poisoning both the tracker's ReID matching and the merge
      // galleries below.
      personEmbs.push(embeddings?.[fi]?.[di] ?? null);
    });
    for (const observation of fin.personBetween ?? []) {
      const detections = observation.persons.filter((d) => !inMirror((d.x0 + d.x1) / 2, (d.y0 + d.y1) / 2));
      recordPeers(personTracker.update(detections, [], observation.t));
    }
    const matches = fin.reused ? [] : personTracker.update(personDets, personEmbs, t);
    recordPeers(matches);
    const tracked = matches.filter(person => person.confirmed);
    // Only fresh observations contribute appearance evidence.
    // Feed this track's ReID gallery (post-run identity merge):
    // keep the embeddings from the track's largest boxes.
    for (const { det, trackId, emb } of tracked) {
      if (!emb || fin.reused) continue;
      const area = Math.max(0, det.x1 - det.x0) * Math.max(0, det.y1 - det.y0);
      let g = galleries.get(trackId);
      if (!g) { g = []; galleries.set(trackId, g); }
      g.push({ emb, area });
      g.sort((a, b) => b.area - a.area);
      if (g.length > REID_GALLERY_MAX) g.length = REID_GALLERY_MAX;
    }
    const persons: TrackedPerson[] = tracked.map(({ det, trackId, strong }) => ({
      trackId,
      box: [det.x0, det.y0, det.x1, det.y1],
      cx: (det.x0 + det.x1) / 2,
      cy: (det.y0 + det.y1) / 2,
      carrying: false,
      weak: !strong,
    }));
    // --- equipment tracks (carrier proxy in rack-only mode) ---
    // Dumbbells and barbells are one pool: a single detection list,
    // a single tracker, a single rack count.
    const equipment: Det[] = [...fin.dumbbells, ...fin.barbellDets].filter(d => !inMirror((d.x0 + d.x1) / 2, (d.y0 + d.y1) / 2));
    const eqTracked = fin.reused ? [] : equipmentTracker.update(equipment, equipment.map(() => null), t);

    // --- rack count (clamped) — equipment pool inside either rack polygon ---
    // COUNTING FIX (see the header note): the total runs on a
    // COUNTED set, not the raw in-zone total. The raw total
    // saturates — a taken dumbbell is replaced in the count by the
    // same dumbbell held in the taker's hand over the rack, or by
    // a double box on its neighbour — so the total never fell and,
    // while events came from it, no take could ever register. This
    // series is diagnostics only now (per-slot occupancy below is
    // the event source), but the exclusions stay so the timeline
    // shows the honest counted total. Excluded from the count (and
    // ONLY from the count; carrying/tracking/overlay keep the full
    // list): (1) double boxes — of two in-zone boxes overlapping
    // by > 0.30 IoU only the stronger counts (the decoder's NMS
    // already removed > 0.45 pairs; neighbours on the rail abut
    // rather than overlap by a third, so a > 0.30 pair is one
    // physical item seen twice); (2) held items — a detection
    // mostly inside a tracked person's box is in a hand, not on
    // the rack (an item cannot be both).
    const inZone: Det[] = [];
    for (const d of equipment) {
      const cx = (d.x0 + d.x1) / 2;
      const cy = (d.y0 + d.y1) / 2;
      if (inRack(cx, cy)) inZone.push(d);
    }
    const detectedN = inZone.length;
    const persistentRack = rackPersistence.update(inZone.filter(d => d.cls === "dumbbell"), t, 1/p.sampleFps, !!fin.reused);
    const rackPersistentCount = persistentRack.length + inZone.filter(d => d.cls !== "dumbbell").length;
    const deduped: Det[] = [];
    for (const d of [...inZone].sort((a, b) => b.conf - a.conf)) {
      const box: [number, number, number, number] = [d.x0, d.y0, d.x1, d.y1];
      if (deduped.some((k) => iou(box, [k.x0, k.y0, k.x1, k.y1]) > 0.3)) {
        dupesDroppedTotal += 1;
        continue;
      }
      deduped.push(d);
    }
    let countedN = 0;
    for (const d of deduped) {
      // Held test for COUNTING: at least 60% of the item's own box
      // inside a tracked person's box. Centre-in-box alone is too
      // weak here — a person standing at the rack has the centres
      // of several RACKED dumbbells behind them inside their box,
      // and excluding those would drop the count every time anyone
      // stands at the rack. An item actually in a hand sits within
      // the body's outline; a racked item peeking out from behind
      // the person straddles their box edge, so most of its box
      // stays outside. (The carrying signal below keeps its own
      // centre-in-box test — only the count uses containment.)
      const area = Math.max(0, d.x1 - d.x0) * Math.max(0, d.y1 - d.y0);
      const held = carrierMode === "person" && area > 0 && persons.some((pr) => {
        const ix = Math.max(0, Math.min(d.x1, pr.box[2]) - Math.max(d.x0, pr.box[0]));
        const iy = Math.max(0, Math.min(d.y1, pr.box[3]) - Math.max(d.y0, pr.box[1]));
        return (ix * iy) / area >= 0.6;
      });
      if (held) {
        heldExcludedTotal += 1;
        continue;
      }
      countedN += 1;
    }
    // Keep the PRE-clamp counts for diagnostics: when the detector
    // sees more than a full rack (extra boxes are common on a full
    // rack — a dumbbell resting on the floor inside the zone), the
    // clamp pins the level at rackFull and a real take stays
    // invisible until the counted count falls below full. Without
    // these numbers, "pinned at the clamp" looks exactly like
    // "nothing happened in the video".
    if (countedN > p.rackFull) overFullFrames += 1;
    if (detectedN > maxDetected) maxDetected = detectedN;
    if (minDetected === null || detectedN < minDetected) minDetected = detectedN;
    if (prevDetected !== null && detectedN !== prevDetected) detectedTransitions += 1;
    prevDetected = detectedN;
    detectedFreq.set(detectedN, (detectedFreq.get(detectedN) ?? 0) + 1);
    if (countedN > maxCounted) maxCounted = countedN;
    if (minCounted === null || countedN < minCounted) minCounted = countedN;
    const rackN = Math.min(countedN, p.rackFull);
    // (rawTransitions / heldTransitions now count per-slot changes
    // and confirmed slot flips — see the slot state machine below.)

    const observations = calibrated ? observeSlots(physicalBoxes, equipment, personDets.map((d) =>
      [d.x0, d.y0, d.x1, d.y1]), fin.reused, fin.visibleEmpty?.map((clear, i) => clear && !machineBehind[i]),
      equipment.filter(d => onMachine((d.x0 + d.x1) / 2, (d.y0 + d.y1) / 2)).map(d => [d.x0, d.y0, d.x1, d.y1])) : null;
    if (observations) observations.states = rackPersistence.slotEvidence(observations.states, physicalBoxes,
      equipment.filter(d => d.cls !== "dumbbell"));
    const carrying = new Set<number>();
    if (!fin.reused) {
      motion.prune(t);
      for (const { det, trackId } of eqTracked) {
        if (det.cls !== "dumbbell") continue;
        const cx = (det.x0 + det.x1) / 2, cy = (det.y0 + det.y1) / 2;
        const contains = ([x0, y0, x1, y1]: SlotBox) => cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1;
        const candidates = persons.filter(person => contains(person.box));
        for (const person of candidates) if (!person.weak) carrying.add(person.trackId);
        // A low-confidence person or shared containment gives no unique
        // actor, and therefore cannot provide a pickup or a release.
        const covered = personDets.some(person => contains([person.x0, person.y0, person.x1, person.y1]));
        const owner = candidates.length === 1 && !candidates[0]!.weak ? candidates[0]! :
          covered ? undefined : null;
        const lastVisible = owner ? visiblePeople.get(owner.trackId) : undefined;
        motion.update(trackId, { t, det, owner, slot: observations?.matches.get(det) ?? null },
          lastVisible !== undefined && t - lastVisible <= Math.max(2 / p.sampleFps, 1));
      }
      for (const person of persons) if (!person.weak) visiblePeople.set(person.trackId, t);
    }
    for (const pr of persons) pr.carrying = carrying.has(pr.trackId);

    // --- track stats ---
    for (const pr of persons) {
      let st = trackStats.get(pr.trackId);
      if (!st) { st = { trackId: pr.trackId, frames: 0, firstT: t, lastT: t, carryingFrames: 0, score: 0, mirrorExcluded: 0 }; trackStats.set(pr.trackId, st); }
      st.frames += 1;
      st.lastT = t;
      if (pr.carrying) st.carryingFrames += 1;
    }
    void mirrorDropped;

    // --- median smooth + display hold (diagnostics only) ---
    // The counted total is still smoothed (median 5) and held for
    // the timeline / frame inspector (rackSmooth / rackHeld), but
    // it produces NO events anymore — the per-slot machine below
    // does. The hold here keeps the same forgiving reset so the
    // displayed held line behaves as it always did.
    rackHist.push(rackN);
    if (rackHist.length > 5) rackHist.shift();
    const smooth = median(rackHist);
    if (level === null) level = smooth;
    if (smooth !== level) {
      holdReset = 0;
      hold += 1;
      const holdFramesNeeded = Math.max(1, Math.round(p.holdSeconds * p.sampleFps));
      if (hold >= holdFramesNeeded) {
        level = smooth;
        hold = 0;
      }
    } else {
      holdReset += 1;
      if (holdReset >= 2) { hold = 0; holdReset = 0; }
    }

    if (observations) {
      observations.states.forEach((raw, si) => {
        if (raw !== "unknown") {
          if (lastPhysicalRaw[si] !== "unknown" && lastPhysicalRaw[si] !== raw) rawTransitions++;
          lastPhysicalRaw[si] = raw;
        }
        const change = slotHistory[si]!.update(raw, t, p.holdSeconds, 1 / p.sampleFps);
        if (!change) return;
        const from = slotsOccupied;
        slotState[si] = change.state === "occupied";
        if (slotState[si]) slotsOccupied++;
        else if (!change.baseline) slotsOccupied--;
        if (change.baseline) return;
        heldTransitions++;
        flips.push({ slot: si, at: change.observedAt, confirmedAt: t, from, to: slotsOccupied, kind: slotState[si] ? "RETURN" : "TAKE" });
      });
    } else if (!fin.reused) {
      const observedBins = computeSlotOccupancy(inZone.filter(d => d.cls === "dumbbell"), videoW, videoH, zones);
      const rawOcc = rackPersistence.ready ? rackPersistence.projectionEvidence(
        computeSlotOccupancy(persistentRack, videoW, videoH, zones)) : [];
      if (rackPersistence.ready) rawOcc.forEach((occupied, si) => {
        if (prevSlotRaw && occupied !== prevSlotRaw[si]) rawTransitions++;
        // A current occupied observation cancels an empty candidate immediately.
        // A persistence-only reading is unknown and cannot advance a flip timer.
        if (observedBins[si] && slotState[si]) {
          slotPending[si] = 0;
          slotAgree[si] = 0;
          return;
        }
        if (observedBins[si] !== occupied) return;
        if (occupied === slotState[si]) {
          slotAgree[si] = (slotAgree[si] ?? 0) + 1;
          if (slotAgree[si]! >= 2) {
            slotPending[si] = 0;
            slotAgree[si] = 0;
          }
          return;
        }
        slotAgree[si] = 0;
        slotPending[si] = (slotPending[si] ?? 0) + 1;
        if (slotPending[si]! < slotHoldFrames) return;
        slotState[si] = occupied;
        slotsOccupied += occupied ? 1 : -1;
        heldTransitions++;
        slotPending[si] = 0;
      });
      if (rackPersistence.ready) prevSlotRaw = rawOcc;
    }
    if (fi === 0) startSlots = slotsOccupied;
    if (slotsOccupied < minSlots) minSlots = slotsOccupied;
    if (slotsOccupied > maxSlots) maxSlots = slotsOccupied;

    frames.push({
      t, reused: fin.reused,
      rackRaw: rackN,
      rackDetected: detectedN,
      rackCounted: countedN,
      rackPersistentCount: rackPersistence.ready ? rackPersistentCount : undefined,
      rackSmooth: smooth,
      rackHeld: level,
      slotsOccupied,
      slotStates: [...slotState],
      slotPending: calibrated ? slotHistory.map((h) => h.pending) : slotPending.map((n) => n > 0),
      slotObservations: observations?.states.map((state, si) => slotHistory[si]!.state === "unknown" ? "unknown" : state),
      dumbbells: fin.dumbbells,
      barbellDets: fin.barbellDets,
      equipment,
      displayEquipment: equipmentDisplay.update(equipment, t, !!fin.reused),
      persons,
      carryingIds: [...carrying],
      carrierMode,
    });
  });

  // Correlate carrying transitions with nearby physical slots when
  // available. Projection bins and uncorrelated flips stay diagnostic.
  const usedFlips = new Set<typeof flips[number]>();
  const ordered = motion.events.sort((a, b) => a.t - b.t);
  const carryStartTotal = ordered.filter(event => event.kind === "TAKE").length;
  const carryStopTotal = ordered.length - carryStartTotal;
  const associatedSlot = (transition: CarryTransition) => {
    const [x, y] = transition.point;
    const matches = flips.filter(flip => {
      if (flip.kind !== transition.kind || usedFlips.has(flip) ||
          Math.abs(flip.at - transition.t) > p.carryWindowSeconds) return false;
      if (transition.slot !== null) return flip.slot === transition.slot;
      const [x0, y0, x1, y1] = physicalBoxes[flip.slot]!;
      const margin = Math.min(x1 - x0, y1 - y0) * 0.5;
      return x >= x0 - margin && x <= x1 + margin && y >= y0 - margin && y <= y1 + margin;
    });
    if (matches.length !== 1) return transition.slot;
    usedFlips.add(matches[0]!);
    return matches[0]!.slot;
  };

  const matchingTake = (trackId: number, slot: number | null, itemId: number) => {
    const one = (candidates: PendingTake[]) => {
      const exactItem = candidates.find(take => take.itemId === itemId);
      if (exactItem) return exactItem;
      const sameSlot = slot === null ? [] : candidates.filter(take => take.slot === slot);
      return sameSlot.length === 1 ? sameSlot[0] : candidates.length === 1 ? candidates[0] : undefined;
    };
    const own = pendingTakes.filter(take => take.trackId === trackId);
    if (own.length) return one(own);
    const openSlot = slot === null ? [] : pendingTakes.filter(take => take.slot === slot);
    if (openSlot.length) return one(openSlot);
    const openItem = pendingTakes.find(take => take.itemId === itemId);
    if (openItem) return openItem;
    const late = expiredTakes.filter(take => take.trackId === trackId || (slot !== null && take.slot === slot));
    if (late.length) return one(late);
    if (expiredTakes.length === 1 && pendingTakes.length === 0) return expiredTakes[0];
    return undefined;
  };

  let frameIndex = 0;
  const lastPickup = new Map<number, { t: number; group: number }>();
  for (const transition of ordered) {
    const { t, confirmedAt, trackId, itemId, kind } = transition;
    const slot = associatedSlot(transition);
    expireGrace(t);
    while (frameIndex + 1 < frames.length && frames[frameIndex + 1]!.t <= t) frameIndex++;
    const from = frames[Math.max(0, frameIndex - 1)]?.slotsOccupied ?? 0;
    const to = frames[frameIndex]?.slotsOccupied ?? from;
    const evidence = transition.slotCrossing ? "carrying-and-slot-crossing" : "carrying";
    if (kind === "TAKE") {
      const takeId = ++takeSeq;
      const previousPickup = lastPickup.get(trackId);
      const pickupGroup = previousPickup && t - previousPickup.t <= 1 ? previousPickup.group : takeId;
      if (pickupGroup === takeId) lastPickup.set(trackId, { t, group: pickupGroup });
      const event: LiveEvent = { t, confirmedAt, kind, slot, trackId, takeId, pickupGroup, holderTrackId: trackId, from, to,
        evidence, label: `Take — ${slotText(slot)}`, carryTime: t, durationSec: null, points: 0, scored: false,
        confirmed: true, note: `Track ${trackId} began carrying equipment at the rack.` };
      events.push(event);
      pendingTakes.push({ event, t, trackId, takeId, itemId, slot, missed: false });
      continue;
    }

    const take = matchingTake(trackId, slot, itemId);
    if (take) {
      take.event.holderTrackId = null;
      pendingTakes = pendingTakes.filter(candidate => candidate !== take);
      const expiredIndex = expiredTakes.indexOf(take);
      if (expiredIndex >= 0) expiredTakes.splice(expiredIndex, 1);
    }
    const scored = !!take && applyScore("RETURN", trackId, take.takeId, take.slot);
    if (scored) scoredPlus++;
    events.push({ t, confirmedAt, kind, slot, trackId, from, to, evidence, takeId: take?.takeId ?? null, carryTime: t,
      durationSec: take ? Math.round(t - take.t) : null, points: scored ? p.ptsPlus : 0, scored, confirmed: true,
      label: `${take?.missed ? "Late return" : "Return"} — ${slotText(slot)}`,
      note: take ? `Track ${trackId} re-racked equipment from take #${take.takeId}.${take.missed ? " The taker’s earlier MISSING stands." : ""}`
        : "Placement observed at the rack. The corresponding take could not be identified uniquely. Review before awarding points.",
    });
  }
  const lastT = inputs[inputs.length - 1]?.t ?? 0;
  expireGrace(lastT);
  for (const take of pendingTakes) {
    events.push({
      ...take.event, kind: "PENDING", label: `Take still open — ${slotText(take.slot)}`,
      durationSec: Math.round(lastT - take.t), points: 0, scored: false,
      note: `Take #${take.takeId} remains open at the end of the clip.`,
    });
  }

  events.sort((a, b) => a.t - b.t);

  // --- post-hoc ReID identity merge (mirrors reid_pipeline.py) ---
  // The tracker alone leaves one person split across several IDs
  // whenever an occlusion outlasts its buffer — the "track jumps
  // from one person to another" the operator sees. The fix that
  // worked in Python (39 tracks → 15 identities) runs here, after
  // the run: union tracks whose ReID galleries match at cosine
  // ≥ 0.60. Scoring is NOT re-done: events keep their raw track
  // attribution and gain the identity label on top, so the merge
  // can never invent or move a point — it only tells the operator
  // which fragments are the same person.
  const identities: IdentitySummary[] = [];
  const trackIdentity: Record<number, string> = {};
  if (carrierMode === "person" && trackStats.size > 0) {
    const withEmbs = [...galleries.keys()].filter((tid) => (galleries.get(tid)?.length ?? 0) > 0);
    if (withEmbs.length === 0) {
      log.push("ReID identity merge: skipped — no track produced a ReID embedding (the ReID model was not loaded for this run), so the IDs above are raw tracker IDs and one person may appear under two of them after a long occlusion. The ReID model ships with the console and loads automatically in step 1; reload it there and re-run to get merged identities.");
    } else {
      // Union-find over the tracks that have galleries.
      const parent = new Map<number, number>(withEmbs.map((tid) => [tid, tid]));
      const find = (x: number): number => {
        let root = x;
        while ((parent.get(root) ?? root) !== root) root = parent.get(root) ?? root;
        let cur = x;
        while ((parent.get(cur) ?? cur) !== root) {
          const nxt = parent.get(cur) ?? cur;
          parent.set(cur, root);
          cur = nxt;
        }
        return root;
      };
      const membersByRoot = new Map(withEmbs.map(id => [id, [id]]));
      const candidates: Array<{ a: number; b: number; similarity: number }> = [];
      const pairBest = new Map<string, number>();
      for (let i = 0; i < withEmbs.length; i++) {
        for (let j = i + 1; j < withEmbs.length; j++) {
          const a = withEmbs[i] ?? 0;
          const b = withEmbs[j] ?? 0;
          if (seenTogether.get(a)?.has(b)) continue;
          const ga = galleries.get(a) ?? [];
          const gb = galleries.get(b) ?? [];
          let best = 0;
          for (const ea of ga) {
            for (const eb of gb) {
              const s = cosineSim(ea.emb, eb.emb);
              if (s > best) best = s;
            }
          }
          if (best >= REID_MERGE_THRESHOLD) {
            pairBest.set(mergePairKey(a, b), best);
            candidates.push({ a, b, similarity: best });
          }
        }
      }
      // A chain of similar fragments must never combine two tracks seen
      // together. Apply the strongest available joins first.
      candidates.sort((a, b) => b.similarity - a.similarity);
      for (const { a, b } of candidates) {
        const ra = find(a), rb = find(b);
        if (ra === rb) continue;
        const groupA = membersByRoot.get(ra)!;
        const groupB = membersByRoot.get(rb)!;
        if (groupA.some(id => groupB.some(other => seenTogether.get(id)?.has(other)))) continue;
        parent.set(rb, ra);
        groupA.push(...groupB);
        membersByRoot.delete(rb);
      }
      const groups = new Map<number, number[]>();
      for (const tid of withEmbs) {
        const r = find(tid);
        const arr = groups.get(r);
        if (arr) arr.push(tid);
        else groups.set(r, [tid]);
      }
      interface GroupCand { tids: number[]; frames: number; firstT: number }
      const cands: GroupCand[] = [];
      const grouped = new Set<number>();
      for (const tids of groups.values()) {
        const frames = tids.reduce((s, tid) => s + (trackStats.get(tid)?.frames ?? 0), 0);
        // Python keeps a lone track as an identity only when it
        // lasted (MIN_FRAMES); merged groups are kept at any length.
        if (tids.length === 1 && frames < IDENTITY_MIN_FRAMES) continue;
        const sorted = [...tids].sort((x, y) => x - y);
        sorted.forEach((tid) => grouped.add(tid));
        cands.push({
          tids: sorted,
          frames,
          firstT: Math.min(...sorted.map((tid) => trackStats.get(tid)?.firstT ?? 0)),
        });
      }
      // Long tracks that never produced an embedding still become
      // singleton identities (Python's faceless-track rule).
      for (const [tid, st] of trackStats) {
        if (grouped.has(tid) || galleries.has(tid)) continue;
        if (st.frames >= IDENTITY_MIN_FRAMES) {
          grouped.add(tid);
          cands.push({ tids: [tid], frames: st.frames, firstT: st.firstT });
        }
      }
      // Stable identity labels in order of first appearance.
      cands.sort((a, b) => a.firstT - b.firstT || (a.tids[0] ?? 0) - (b.tids[0] ?? 0));
      cands.forEach((cand, idx) => {
        const label = `P${idx + 1}`;
        let bestCos: number | null = null;
        for (let i = 0; i < cand.tids.length; i++) {
          for (let j = i + 1; j < cand.tids.length; j++) {
            const s = pairBest.get(mergePairKey(cand.tids[i] ?? 0, cand.tids[j] ?? 0));
            if (s !== undefined && (bestCos === null || s > bestCos)) bestCos = s;
          }
        }
        identities.push({
          identity: label,
          trackIds: cand.tids,
          frames: cand.tids.reduce((s, tid) => s + (trackStats.get(tid)?.frames ?? 0), 0),
          firstT: Math.min(...cand.tids.map((tid) => trackStats.get(tid)?.firstT ?? 0)),
          lastT: Math.max(...cand.tids.map((tid) => trackStats.get(tid)?.lastT ?? 0)),
          carryingFrames: cand.tids.reduce((s, tid) => s + (trackStats.get(tid)?.carryingFrames ?? 0), 0),
          score: cand.tids.reduce((s, tid) => s + (trackStats.get(tid)?.score ?? 0), 0),
          bestCosine: bestCos,
        });
        for (const tid of cand.tids) trackIdentity[tid] = label;
      });
      for (const e of events) {
        if (e.trackId !== null) e.identity = trackIdentity[e.trackId] ?? null;
      }
      const mergedGroups = identities.filter((x) => x.trackIds.length > 1);
      if (mergedGroups.length > 0) {
        const desc = mergedGroups
          .map((g) => `${g.identity} = ${g.trackIds.map((tid) => `Track ${tid}`).join(" + ")} (best cosine ${(g.bestCosine ?? 0).toFixed(2)})`)
          .join("; ");
        log.push(`ReID identity merge (post-run · per-track gallery of the ${REID_GALLERY_MAX} largest-box embeddings · pair score = best cross-gallery cosine · union at ≥ ${REID_MERGE_THRESHOLD.toFixed(2)} — the reid_pipeline.py rule): ${trackStats.size} person track(s) → ${identities.length} identities. Merged: ${desc}. Events and the Tracks card now read by identity (P-number); the raw track IDs are kept alongside, and every join is printed here with its cosine so you can judge it.`);
      } else {
        log.push(`ReID identity merge: ${trackStats.size} person track(s) → ${identities.length} identities — no track pair reached cosine ${REID_MERGE_THRESHOLD.toFixed(2)}, so nothing was merged: either the tracker already held each person under one ID through this video, or split fragments looked too different to join safely. Fragments under ${IDENTITY_MIN_FRAMES} frames get no identity of their own.`);
      }
    }
  }

  const unconfirmedCount = events.filter((e) => e.kind === "UNCONFIRMED").length;
  const inconclusiveCount = events.filter(e => e.kind === "INCONCLUSIVE" || (e.kind === "RETURN" && !e.scored)).length;
  const pendingCount = events.filter((e) => e.kind === "PENDING").length;
  const netPoints = scoredPlus * p.ptsPlus + scoredMinus * p.ptsMinus;
  // Detection funnel: an event must pass three stages — a slot's
  // raw occupancy has to change, the change has to survive the
  // per-slot hold, and carrying has to confirm it. A run that finds
  // nothing used to end with a bare "0", leaving the operator to
  // guess which stage stopped everything (the "events are happening
  // in the video, why is it not detecting them" report — where the
  // total count was pinned at full the whole run, which is exactly
  // the failure per-slot occupancy replaces). The funnel line and
  // the stage-specific explanation below answer that from the run's
  // own numbers.
  const totalFrames = frames.length;
  const overPct = totalFrames ? Math.round((overFullFrames / totalFrames) * 100) : 0;
  // The detector's usual full-rack reading: the most frequent
  // pre-clamp detected count across the run (total-count
  // diagnostics; the slots do not use it).
  let detectedMode = 0;
  let detectedModeFreq = 0;
  for (const [v, n] of detectedFreq) {
    if (n > detectedModeFreq) { detectedMode = v; detectedModeFreq = n; }
  }
  const exclNote = heldExcludedTotal + dupesDroppedTotal > 0
    ? ` · total-count diagnostics: detected ${minDetected ?? 0}–${maxDetected}, counted ${minCounted ?? 0}–${maxCounted} after excluding ${heldExcludedTotal} held-in-hand + ${dupesDroppedTotal} double-box detection(s) (counted above full in ${overPct}% of frames — the total pinning that used to hide takes; the slots ignore it)`
    : ` · total-count diagnostics: detected ${minDetected ?? 0}–${maxDetected}, counted ${minCounted ?? 0}–${maxCounted}, no exclusions (counted above full in ${overPct}% of frames — the slots ignore the total either way)`;
  log.push(`Detection funnel: ${totalFrames} samples · slots occupied ${minSlots}–${maxSlots} of ${SLOT_COUNT} (start ${startSlots} → end ${slotsOccupied}) · ${rawTransitions} raw slot change(s) → ${heldTransitions} confirmed slot flip(s) · ${carryStartTotal} carry start(s) / ${carryStopTotal} carry stop(s) seen${exclNote}.`);
  if (calibrated && !heldTransitions) {
    log.push(`No slot changed with ${p.holdSeconds}s of consecutive visible evidence.`);
  } else if (unconfirmedCount) {
    log.push(`${unconfirmedCount} slot change(s) need review because equipment movement or carrier attribution was ambiguous.`);
  }
  const identityNote = identities.length > 0
    ? ` across ${trackStats.size} person track(s) → ${identities.length} identit${identities.length === 1 ? "y" : "ies"} after the ReID merge`
    : ` across ${trackStats.size} person track(s)`;
  log.push(`Done: ${scoredPlus} scored return(s), ${scoredMinus} missed, ${unconfirmedCount} unconfirmed, ${inconclusiveCount} inconclusive, ${pendingCount} pending · net ${netPoints > 0 ? "+" : ""}${netPoints} pt(s)${identityNote}.`);

  return {
    frames, events, physicalSlots: calibrated,
    tracks: [...trackStats.values()].sort((a, b) => a.trackId - b.trackId),
    identities,
    trackIdentity,
    log, scoredPlus, scoredMinus, pendingCount, unconfirmedCount, inconclusiveCount,
    netPoints, rawTransitions, heldTransitions,
    diagnostics: {
      samples: totalFrames,
      minDetected: minDetected ?? 0,
      maxDetected,
      overFullFrames,
      detectedTransitions,
      heldExcluded: heldExcludedTotal,
      dupesDropped: dupesDroppedTotal,
      minCounted: minCounted ?? 0,
      maxCounted,
      detectedMode,
      carryStarts: carryStartTotal,
      carryStops: carryStopTotal,
      carrierMode,
      trackCount: trackStats.size,
      identityCount: identities.length,
      mergedGroups: identities.filter((x) => x.trackIds.length > 1).length,
      minSlots,
      maxSlots,
      startSlots,
      endSlots: slotsOccupied,
      slotFlips: heldTransitions,
    },
  };
}

export const TRACK_COLORS = ["#5b83f5", "#0da678", "#f5a300", "#e5484d", "#0e9594", "#c2497c", "#7c5cd6", "#e07b1e", "#4a6fa5", "#8a6d1e"];
export function trackColor(id: number): string {
  return TRACK_COLORS[(Math.max(1, id) - 1) % TRACK_COLORS.length] ?? "#68779a";
}
