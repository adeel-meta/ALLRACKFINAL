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
// per-slot occupancy (above) is the event source, and it applies
// the same held exclusion per slot (centre-in-box, as in
// analyze_slots.py). Carrying, tracking and the overlay keep
// using the FULL detection list, and every exclusion is totalled
// in the run diagnostics so the operator can see exactly what was
// not counted, and why.

export interface Det {
  x0: number; y0: number; x1: number; y1: number;
  conf: number;
  cls: string;
}

export interface FrameInput {
  t: number;
  /** All cam04cctv-v1 "dumbbell" detections, native video coords. */
  dumbbells: Det[];
  /** All cam04cctv-v1 "barbell" detections, native video coords.
   *  Barbells are the SAME equipment pool as dumbbells — the rack
   *  count, carrying and scoring never distinguish them. */
  barbellDets: Det[];
  /** Person detections (COCO YOLO), native coords. Empty in rack-only mode. */
  persons: Det[];
  plates: number;
  barbells: number;
}

export interface TrackedPerson {
  trackId: number;
  box: [number, number, number, number];
  cx: number;
  cy: number;
  carrying: boolean;
}

export interface FrameResult {
  t: number;
  rackRaw: number;
  /** Equipment detected inside the rack zones BEFORE the rackFull
   *  clamp. Diagnostics only — events come from the per-slot states
   *  below, never from this total. When this sits above rackFull,
   *  the clamp is pinning the counted level; per-slot occupancy is
   *  unaffected by that pinning. */
  rackDetected: number;
  /** The counted total, BEFORE the clamp: in-zone detections minus
   *  held-in-hand items (≥ 60% of the item's box inside a tracked
   *  person's box — in a hand, not on the rack) and minus double
   *  boxes (> 0.30 IoU with a stronger in-zone box). Equals
   *  rackDetected when nothing was excluded. Diagnostics only. */
  rackCounted: number;
  rackSmooth: number;
  rackHeld: number;
  /** Confirmed occupied slots (of 32) after this frame's per-slot
   *  state machine — the series events are derived from. */
  slotsOccupied: number;
  /** Confirmed per-slot state: true = OCCUPIED, false = EMPTY. */
  slotStates: boolean[];
  /** Per-slot pending flip: the raw occupancy currently disagrees
   *  with the confirmed state and the hold is running (the slot
   *  strip paints these amber). */
  slotPending: boolean[];
  dumbbells: Det[];
  barbellDets: Det[];
  /** dumbbells + barbellDets — the single equipment pool the rack
   *  count and carrying are computed from. */
  equipment: Det[];
  persons: TrackedPerson[];
  carryingIds: number[];
  /** In rack-only mode these are equipment-track ids acting as carriers. */
  carrierMode: "person" | "dumbbell";
}

export interface LiveEvent {
  t: number;
  kind: "TAKE" | "RETURN" | "MISSING" | "PENDING" | "UNCONFIRMED" | "INCONCLUSIVE";
  label: string;
  /** Occupied-slot count before / after the flip (event source is
   *  per-slot occupancy, so from/to are slot counts, not totals). */
  from: number;
  to: number;
  /** The rail slot (0–31) this event belongs to; null only for
   *  events that predate the per-slot source. */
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
export interface LabZones {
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

/**
 * Raw per-slot occupancy for one frame (mirrors analyze_slots.py):
 * a slot is occupied when a DUMBBELL centre inside the MAIN rack
 * polygon projects into its interval — excluding any dumbbell whose
 * centre sits inside a person's box (carried, not racked; without
 * this the taken dumbbell keeps its own slot occupied while it sits
 * in the taker's hand at the rack, and no take ever registers).
 * `personBoxes` are the tracked (mirror-filtered) persons' boxes;
 * pass an empty list in rack-only mode.
 */
function zonePoly(custom: Array<[number, number]> | undefined, fallback: Array<[number, number]>): Array<[number, number]> {
  return custom && custom.length >= 3 ? custom : fallback;
}

export function computeSlotOccupancy(
  dumbbells: Det[],
  personBoxes: Array<[number, number, number, number]>,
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
    const held = personBoxes.some(
      ([bx0, by0, bx1, by1]) => bx0 <= cx && cx <= bx1 && by0 <= cy && cy <= by1,
    );
    if (held) continue;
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
): PipelineOutput {
  const log: string[] = [];
  const rackMain = scalePoly(zonePoly(zones?.rackMain, RACK_MAIN), videoW, videoH);
  const rackCenter = scalePoly(zonePoly(zones?.rackCenter, RACK_CENTER), videoW, videoH);
  const mirror = scalePoly(zonePoly(zones?.mirror, MIRROR_POLY), videoW, videoH);
  const centerPt: [number, number] = [RACK_CENTER_PT[0] * (videoW / NATIVE_W), RACK_CENTER_PT[1] * (videoH / NATIVE_H)];
  const inRack = (cx: number, cy: number) => pointInPolygon(cx, cy, rackMain) || pointInPolygon(cx, cy, rackCenter);
  const inMirror = (cx: number, cy: number) => pointInPolygon(cx, cy, mirror);

  const hasPersons = inputs.some((f) => f.persons.length > 0);
  const carrierMode: "person" | "dumbbell" = hasPersons ? "person" : "dumbbell";
  const personTracker = new IouTracker(4, !!embeddings);
  // One tracker for the whole equipment pool (dumbbells + barbells).
  const equipmentTracker = new IouTracker(4, false);
  const carryHoldFrames = Math.max(1, Math.round(p.carryHoldSeconds * p.sampleFps));

  const debounced = new Map<number, boolean>();
  const carryStreak = new Map<number, { startT: number; count: number }>();
  const nocarryStreak = new Map<number, { startT: number; count: number }>();
  const carryMiss = new Map<number, number>();
  const carryStarts: Array<{ t: number; tid: number }> = [];
  const carryStops: Array<{ t: number; tid: number }> = [];

  const rackHist: number[] = [];
  let level: number | null = null;
  let hold = 0;
  let holdReset = 0;

  // --- per-slot state (the event source; mirrors analyze_slots.py) ---
  // Confirmed state per slot (true = OCCUPIED, all start OCCUPIED as
  // in Python), the consecutive disagreeing-sample counter toward a
  // flip, the consecutive agreeing-sample counter for the forgiving
  // reset, and the time the pending flip first appeared (the anchor
  // for the carrying window).
  const slotState: boolean[] = new Array<boolean>(SLOT_COUNT).fill(true);
  const slotPending = new Array<number>(SLOT_COUNT).fill(0);
  const slotAgree = new Array<number>(SLOT_COUNT).fill(0);
  const slotChangeT: Array<number | null> = new Array<number | null>(SLOT_COUNT).fill(null);
  const slotHoldFrames = Math.max(1, Math.round(p.holdSeconds * p.sampleFps));
  let slotsOccupied = SLOT_COUNT;
  let prevSlotRaw: boolean[] | null = null;
  let minSlots = SLOT_COUNT;
  let maxSlots = SLOT_COUNT;
  let startSlots = SLOT_COUNT;

  const frames: FrameResult[] = [];
  const events: LiveEvent[] = [];
  const trackStats = new Map<number, TrackSummary>();
  // Per-track ReID galleries for the post-run identity merge:
  // each track's embeddings from its LARGEST person boxes (the
  // clearest views), capped at REID_GALLERY_MAX — the gallery
  // reid_pipeline.py builds before merging.
  const galleries = new Map<number, Array<{ emb: Float32Array; area: number }>>();
  const ledgers = new Map<number, { score: number; keys: Set<string> }>();
  interface PendingTake { t: number; trackId: number; takeId: number; slot: number; from: number; to: number; missed: boolean }
  let pendingTakes: PendingTake[] = [];
  /** Takes whose grace already expired (MISSING scored to the
   *  taker). Kept so a later refill of the SAME slot still scores
   *  +1 to whoever re-racks it — returns have no time limit. */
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
  let carryStartTotal = 0;
  let carryStopTotal = 0;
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
  const applyScore = (kind: "RETURN" | "MISSING", tid: number | null, takeId: number, slot: number): boolean => {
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
  const expireGrace = (nowT: number) => {
    // A take whose grace expires scores MISSING (−1 to the taker)
    // and moves to the expired list: a later refill of the SAME
    // slot still scores +1 to whoever re-racks it — returns have
    // no time limit (mirrors analyze_slots.py's expired_takes).
    const still: PendingTake[] = [];
    for (const tk of pendingTakes) {
      if (nowT - tk.t > p.graceSeconds) {
        tk.missed = true;
        expiredTakes.push(tk);
        if (applyScore("MISSING", tk.trackId, tk.takeId, tk.slot)) scoredMinus += 1;
        events.push({
          t: tk.t + p.graceSeconds, kind: "MISSING",
          label: `Not returned — slot ${tk.slot} · grace expired`,
          slot: tk.slot,
          from: tk.from, to: tk.to, trackId: tk.trackId, takeId: tk.takeId,
          durationSec: Math.round(nowT - tk.t), points: p.ptsMinus, scored: true, confirmed: true,
          note: `Take #${tk.takeId} (slot ${tk.slot}) at ${tk.t.toFixed(1)}s by Track ${tk.trackId} never returned — grace (${p.graceSeconds}s) expired. Scored ${p.ptsMinus} to the taker. The take stays open: whoever re-racks slot ${tk.slot} later still scores +1.`,
          carryTime: tk.t,
        });
        log.push(`MISSING · take #${tk.takeId} (slot ${tk.slot}, Track ${tk.trackId}) from ${tk.t.toFixed(1)}s expired at ${(tk.t + p.graceSeconds).toFixed(1)}s → ${p.ptsMinus} pt to the taker. Take stays open for a late return (+1 to the re-racker).`);
      } else {
        still.push(tk);
      }
    }
    pendingTakes = still;
  };

  log.push(`Pipeline: PER-SLOT occupancy — ${SLOT_COUNT} calibrated slots on the main-rack rail ((1740,1420)→(2040,490) @2560×1440, scaled to this video) · slot hold ${p.holdSeconds}s (${slotHoldFrames} samples @ ${p.sampleFps} fps, forgiving reset after 2 samples back) · grace ${p.graceSeconds}s · carry window ±${p.carryWindowSeconds}s · carry-hold ${p.carryHoldSeconds}s. Events come from the SLOTS, not the total count: the total saturates — a taken dumbbell is replaced in the count by another detection — so it is diagnostics only now. A dumbbell whose centre sits inside a tracked person's box is HELD, not racked, and never fills a slot. Carrying pool: dumbbells + barbells together (type/weight don't matter). Scoring: −1 to the taker at grace expiry · +1 to whoever re-racks, no time limit.`);
  log.push(hasPersons
    ? "Carrier mode: PERSON tracks — equipment (a dumbbell, or a barbell box overlapping the person) inside a person box counts as carrying (mirrors analyze_segment.py)."
    : "Carrier mode: EQUIPMENT tracks — no person detections in this run, so out-of-rack equipment tracks (dumbbell or barbell) are the carrying evidence. The bundled person detector (yolov8n) is on by default; if it is not Ready in step 1, reload it there and re-run.");
  log.push(`Mirror exclusion ON: person centres inside the left-wall mirror polygon (0,252)–(397,662) @2560×1440 are dropped.`);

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
    const tracked = personTracker.update(personDets, personEmbs, t);
    // Feed this track's ReID gallery (post-run identity merge):
    // keep the embeddings from the track's largest boxes.
    for (const { det, trackId, emb } of tracked) {
      if (!emb) continue;
      const area = Math.max(0, det.x1 - det.x0) * Math.max(0, det.y1 - det.y0);
      let g = galleries.get(trackId);
      if (!g) { g = []; galleries.set(trackId, g); }
      g.push({ emb, area });
      g.sort((a, b) => b.area - a.area);
      if (g.length > REID_GALLERY_MAX) g.length = REID_GALLERY_MAX;
    }
    const persons: TrackedPerson[] = tracked.map(({ det, trackId }) => ({
      trackId,
      box: [det.x0, det.y0, det.x1, det.y1],
      cx: (det.x0 + det.x1) / 2,
      cy: (det.y0 + det.y1) / 2,
      carrying: false,
    }));
    // --- equipment tracks (carrier proxy in rack-only mode) ---
    // Dumbbells and barbells are one pool: a single detection list,
    // a single tracker, a single rack count.
    const equipment: Det[] = [...fin.dumbbells, ...fin.barbellDets];
    const eqTracked = equipmentTracker.update(equipment, equipment.map(() => null), t);
    const eqTrackByDet = new Map<Det, number>();
    for (const r of eqTracked) eqTrackByDet.set(r.det, r.trackId);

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

    // --- raw carrying set ---
    // Person mode: a person carries when equipment overlaps them —
    // a dumbbell centre inside their box (the v3-style signal), or a
    // barbell box overlapping their box (barbells are long; centre-
    // in-box alone would miss most real carries). Rack-only mode:
    // any out-of-rack equipment track is the carrying evidence.
    const carrying = new Set<number>();
    if (carrierMode === "person") {
      for (const d of equipment) {
        const cx = (d.x0 + d.x1) / 2;
        const cy = (d.y0 + d.y1) / 2;
        for (const pr of persons) {
          const [bx0, by0, bx1, by1] = pr.box;
          if (d.cls === "barbell") {
            const overlapX = Math.min(d.x1, bx1) - Math.max(d.x0, bx0);
            const overlapY = Math.min(d.y1, by1) - Math.max(d.y0, by0);
            if (overlapX > 0 && overlapY > 0) carrying.add(pr.trackId);
          } else if (bx0 <= cx && cx <= bx1 && by0 <= cy && cy <= by1) {
            carrying.add(pr.trackId);
          }
        }
      }
    } else {
      for (const d of equipment) {
        const cx = (d.x0 + d.x1) / 2;
        const cy = (d.y0 + d.y1) / 2;
        if (!inRack(cx, cy)) {
          const tid = eqTrackByDet.get(d);
          if (tid !== undefined) carrying.add(tid);
        }
      }
    }
    for (const pr of persons) pr.carrying = carrying.has(pr.trackId);

    // --- debounced carrying transitions (port of Python logic) ---
    for (const tid of carrying) {
      if (debounced.get(tid)) {
        nocarryStreak.delete(tid);
      } else {
        const st = carryStreak.get(tid);
        if (!st) carryStreak.set(tid, { startT: t, count: 1 });
        else carryStreak.set(tid, { startT: st.startT, count: st.count + 1 });
        const cur = carryStreak.get(tid);
        if (cur && cur.count >= carryHoldFrames) {
          debounced.set(tid, true);
          carryStarts.push({ t: cur.startT, tid });
          carryStartTotal += 1;
          carryStreak.delete(tid);
          log.push(`CARRY START · Track ${tid} began carrying at ${cur.startT.toFixed(1)}s (held ${p.carryHoldSeconds}s).`);
        }
      }
    }
    // Tolerant streaks (FIXED rule, mirrors analyze_segment.py): the raw
    // carrying signal flickers — a track drops out of "carrying" for a
    // single sample even mid-carry — so a 1-sample gap must not kill the
    // streak. Only 2 consecutive misses reset it. Without this, a real
    // pick-up rarely sustains the carry-hold and the TAKE is rejected.
    for (const tid of [...carryStreak.keys()]) {
      if (!carrying.has(tid)) {
        const m = (carryMiss.get(tid) ?? 0) + 1;
        if (m >= 2) { carryStreak.delete(tid); carryMiss.delete(tid); }
        else carryMiss.set(tid, m);
      } else carryMiss.delete(tid);
    }
    for (const tid of [...debounced.keys()]) {
      if (debounced.get(tid) && !carrying.has(tid)) {
        const st = nocarryStreak.get(tid);
        if (!st) nocarryStreak.set(tid, { startT: t, count: 1 });
        else nocarryStreak.set(tid, { startT: st.startT, count: st.count + 1 });
        const cur = nocarryStreak.get(tid);
        if (cur && cur.count >= carryHoldFrames) {
          debounced.set(tid, false);
          carryStops.push({ t: cur.startT, tid });
          carryStopTotal += 1;
          nocarryStreak.delete(tid);
          log.push(`CARRY STOP · Track ${tid} stopped carrying at ${cur.startT.toFixed(1)}s (held ${p.carryHoldSeconds}s).`);
        }
      }
    }
    while (carryStarts.length && (carryStarts[0]?.t ?? 0) < t - 120) carryStarts.shift();
    while (carryStops.length && (carryStops[0]?.t ?? 0) < t - 120) carryStops.shift();

    // --- track stats ---
    const statIds = carrierMode === "person" ? persons.map((x) => x.trackId) : [...carrying];
    for (const pr of persons) {
      let st = trackStats.get(pr.trackId);
      if (!st) { st = { trackId: pr.trackId, frames: 0, firstT: t, lastT: t, carryingFrames: 0, score: 0, mirrorExcluded: 0 }; trackStats.set(pr.trackId, st); }
      st.frames += 1;
      st.lastT = t;
      if (pr.carrying) st.carryingFrames += 1;
    }
    void statIds;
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

    // --- per-slot state machine (THE event source) ---
    // Mirror of analyze_slots.py: raw occupancy from dumbbell
    // centres on the MAIN rack only, carried dumbbells excluded
    // (centre inside a tracked person's box = held, not racked).
    // Each slot flips only after its raw state has disagreed with
    // the confirmed state for the full hold; a single flicker back
    // does not reset the hold — 2 consecutive agreeing samples do.
    const personBoxes = persons.map((pr) => pr.box);
    const rawOcc = computeSlotOccupancy(fin.dumbbells, personBoxes, videoW, videoH, zones);
    if (prevSlotRaw) {
      for (let si = 0; si < SLOT_COUNT; si++) {
        if (rawOcc[si] !== prevSlotRaw[si]) rawTransitions += 1;
      }
    }
    prevSlotRaw = rawOcc;
    for (let si = 0; si < SLOT_COUNT; si++) {
      const wantEmpty = !rawOcc[si];
      const isEmpty = !slotState[si];
      if (wantEmpty === isEmpty) {
        slotAgree[si] = (slotAgree[si] ?? 0) + 1;
        if ((slotAgree[si] ?? 0) >= 2) {
          slotPending[si] = 0;
          slotChangeT[si] = null;
          slotAgree[si] = 0;
        }
        continue;
      }
      slotAgree[si] = 0;
      if ((slotPending[si] ?? 0) === 0) slotChangeT[si] = t;
      slotPending[si] = (slotPending[si] ?? 0) + 1;
      if ((slotPending[si] ?? 0) < slotHoldFrames) continue;
      // Confirmed flip of slot si.
      slotPending[si] = 0;
      const t0 = slotChangeT[si] ?? t;
      slotChangeT[si] = null;
      const occBefore = slotsOccupied;
      slotState[si] = !wantEmpty;
      slotsOccupied += wantEmpty ? -1 : 1;
      heldTransitions += 1;
      const kind = wantEmpty ? "TAKE" : "RETURN";
      const winLo = t0 - p.carryWindowSeconds;
      const winHi = t + 2.0;
      const pool = kind === "TAKE" ? carryStarts : carryStops;
      const cands = pool.filter((c) => c.t >= winLo && c.t <= winHi);
      let attrib: number | null = null;
      let carryTime: number | null = null;
      if (cands.length) {
        const posOf = (tid: number): number => {
          const pr = persons.find((x) => x.trackId === tid);
          if (!pr) return 1e12;
          return Math.hypot(pr.cx - centerPt[0], pr.cy - centerPt[1]);
        };
        const sorted = [...cands].sort((a, b) => Math.abs(a.t - t0) - Math.abs(b.t - t0) || posOf(a.tid) - posOf(b.tid));
        attrib = sorted[0]?.tid ?? null;
        carryTime = sorted[0]?.t ?? null;
      }
      if (attrib === null) {
        events.push({
          t, kind: "UNCONFIRMED", label: `${kind} — slot ${si} unconfirmed (noise)`,
          slot: si,
          from: occBefore, to: slotsOccupied, trackId: null, takeId: null,
          durationSec: null, points: 0, scored: false, confirmed: false,
          note: `Slot ${si} ${kind === "TAKE" ? "emptied" : "refilled"} (occupied ${occBefore} → ${slotsOccupied}) at ${t.toFixed(1)}s with no carrying ${kind === "TAKE" ? "START" : "STOP"} within ${p.carryWindowSeconds}s of the slot starting to change — slot noise / occlusion per the 27 Nov rule. NOT scored. Scrub the video to this moment and check by eye.`,
          carryTime: null,
        });
        log.push(`${kind}_UNCONFIRMED · slot ${si} at ${t.toFixed(1)}s · occupied ${occBefore} → ${slotsOccupied} — no carrying change in window → rejected as noise, no score.`);
      } else if (kind === "TAKE") {
        takeSeq += 1;
        events.push({
          t, kind: "TAKE", label: `Take — slot ${si} · confirmed by carrying`,
          slot: si,
          from: occBefore, to: slotsOccupied, trackId: attrib, takeId: takeSeq,
          durationSec: null, points: 0, scored: false, confirmed: true,
          note: `Slot ${si} emptied (occupied ${occBefore} → ${slotsOccupied}). Carrying START by Track ${attrib} at ${(carryTime ?? t).toFixed(1)}s confirms a real take. Grace ${p.graceSeconds}s running — scores only on return / expiry.`,
          carryTime,
        });
        pendingTakes.push({ t, trackId: attrib, takeId: takeSeq, slot: si, from: occBefore, to: slotsOccupied, missed: false });
        log.push(`TAKE #${takeSeq} · slot ${si} at ${t.toFixed(1)}s · occupied ${occBefore} → ${slotsOccupied} · attributed to Track ${attrib} (carry start ${(carryTime ?? t).toFixed(1)}s) · grace started.`);
      } else {
        // RETURN — +1 goes to whoever re-racks the equipment (the
        // track whose carrying STOP confirmed this refill), whenever
        // they do it: returns have NO time limit. The refill closes
        // the open take ON THIS SLOT — a still-open one, or a
        // grace-expired one (whose −1 to the taker stands; this +1
        // is additional, dedup key includes the kind and slot).
        let tk = pendingTakes.find((x) => x.slot === si) ?? null;
        if (tk) pendingTakes = pendingTakes.filter((x) => x !== tk);
        if (!tk) {
          tk = expiredTakes.find((x) => x.slot === si) ?? null;
          if (tk) expiredTakes.splice(expiredTakes.indexOf(tk), 1);
        }
        if (!tk) {
          events.push({
            t, kind: "INCONCLUSIVE", label: `Return — slot ${si} · no matching take`,
            slot: si,
            from: occBefore, to: slotsOccupied, trackId: attrib, takeId: null,
            durationSec: null, points: 0, scored: false, confirmed: true,
            note: `Slot ${si} refilled (occupied ${occBefore} → ${slotsOccupied}) with a carrying STOP by Track ${attrib}, but no open take for this slot (RETURN_NO_TAKE — its take happened before the analysed window, or the slot was already empty when the video started). Inconclusive — never auto-scored. An operator can credit the return manually from the Events page.`,
            carryTime,
          });
          log.push(`RETURN · slot ${si} at ${t.toFixed(1)}s · occupied ${occBefore} → ${slotsOccupied} — no open take for this slot → INCONCLUSIVE (RETURN_NO_TAKE).`);
        } else {
          const dur = Math.round(t - tk.t);
          const ok = applyScore("RETURN", attrib, tk.takeId, si);
          if (ok) scoredPlus += 1;
          const samePerson = tk.trackId === attrib;
          events.push({
            t, kind: "RETURN", label: tk.missed ? `Returned late — slot ${si} · re-racker scores` : `Returned — slot ${si} · re-racker scores`,
            slot: si,
            from: occBefore, to: slotsOccupied, trackId: attrib, takeId: tk.takeId,
            durationSec: dur, points: ok ? p.ptsPlus : 0, scored: ok, confirmed: true,
            note: samePerson
              ? tk.missed
                ? `Take #${tk.takeId} (slot ${si}, Track ${tk.trackId}) already scored ${p.ptsMinus} when the ${p.graceSeconds}s grace expired; the same track has now re-racked it after ${dur}s, so it also scores +${p.ptsPlus} — net 0 for this take.`
                : `Take #${tk.takeId} (slot ${si}) re-racked by its own taker (Track ${attrib}) after ${dur}s → +${p.ptsPlus} to the re-racker. Returns score whenever they happen; the ${p.graceSeconds}s grace only decides the taker's −1.`
              : tk.missed
                ? `Take #${tk.takeId} (slot ${si}) was Track ${tk.trackId}'s — it already scored ${p.ptsMinus} to the taker at grace expiry. Track ${attrib} has now re-racked it after ${dur}s and scores +${p.ptsPlus} for the return.`
                : `Take #${tk.takeId} (slot ${si}) was Track ${tk.trackId}'s; Track ${attrib} re-racked it after ${dur}s and scores +${p.ptsPlus} — the +1 always goes to whoever puts it back, not necessarily the taker.`,
            carryTime,
          });
          log.push(`RETURN · slot ${si} at ${t.toFixed(1)}s · occupied ${occBefore} → ${slotsOccupied} — take #${tk.takeId} re-racked by Track ${attrib} after ${dur}s${tk.missed ? " (take already MISSING — taker's −1 stands)" : ""} → +${p.ptsPlus} pt to Track ${attrib}.`);
        }
      }
    }
    if (fi === 0) startSlots = slotsOccupied;
    if (slotsOccupied < minSlots) minSlots = slotsOccupied;
    if (slotsOccupied > maxSlots) maxSlots = slotsOccupied;

    expireGrace(t);

    frames.push({
      t,
      rackRaw: rackN,
      rackDetected: detectedN,
      rackCounted: countedN,
      rackSmooth: smooth,
      rackHeld: level,
      slotsOccupied,
      slotStates: [...slotState],
      slotPending: slotPending.map((n) => n > 0),
      dumbbells: fin.dumbbells,
      barbellDets: fin.barbellDets,
      equipment,
      persons,
      carryingIds: [...carrying],
      carrierMode,
    });
  });

  const lastT = inputs[inputs.length - 1]?.t ?? 0;
  for (const tk of expiredTakes) {
    // Already scored −1 at grace expiry; the take is still open
    // for a late return (+1 to whoever re-racks the slot) but the
    // window ended first — log it, don't double-report it as an event.
    log.push(`OPEN · take #${tk.takeId} (slot ${tk.slot}, Track ${tk.trackId}) already scored MISSING; still open for a late return (+1 to the re-racker) — the analysed window ended first.`);
  }
  for (const tk of pendingTakes) {
    const age = lastT - tk.t;
    events.push({
      t: tk.t, kind: "PENDING", label: `Take still open — slot ${tk.slot}`,
      slot: tk.slot,
      from: tk.from, to: tk.to, trackId: tk.trackId, takeId: tk.takeId,
      durationSec: Math.round(age), points: 0, scored: false, confirmed: true,
      note: `Take #${tk.takeId} (slot ${tk.slot}) by Track ${tk.trackId} is ${Math.round(age)}s old at the end of the analysed window — still inside the ${p.graceSeconds}s grace, so it is PENDING, not scored. Extend the window to resolve it.`,
      carryTime: tk.t,
    });
    log.push(`PENDING · take #${tk.takeId} (slot ${tk.slot}, Track ${tk.trackId}) still inside grace at end of window — not scored.`);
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
      const pairKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);
      const pairBest = new Map<string, number>();
      for (let i = 0; i < withEmbs.length; i++) {
        for (let j = i + 1; j < withEmbs.length; j++) {
          const a = withEmbs[i] ?? 0;
          const b = withEmbs[j] ?? 0;
          const ga = galleries.get(a) ?? [];
          const gb = galleries.get(b) ?? [];
          let best = 0;
          for (const ea of ga) {
            for (const eb of gb) {
              const s = cosineSim(ea.emb, eb.emb);
              if (s > best) best = s;
            }
          }
          pairBest.set(pairKey(a, b), best);
          if (best >= REID_MERGE_THRESHOLD) {
            const ra = find(a);
            const rb = find(b);
            if (ra !== rb) parent.set(rb, ra);
          }
        }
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
            const s = pairBest.get(pairKey(cand.tids[i] ?? 0, cand.tids[j] ?? 0));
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
  const inconclusiveCount = events.filter((e) => e.kind === "INCONCLUSIVE").length;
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
  if (events.length === 0) {
    if (heldTransitions === 0 && rawTransitions === 0) {
      log.push(`Why no events: no slot's raw occupancy ever changed — no dumbbell centre ever left or entered a slot interval on the main rack rail (slots stayed ${startSlots}–${maxSlots} of ${SLOT_COUNT} occupied; total count for comparison: detected ${minDetected ?? 0}–${maxDetected}). Only the main rack's ${SLOT_COUNT} slots are watched: activity at the centre rack, benches or machines, or dumbbells picked up off the floor, never moves a slot. If takes ARE visible on the main rack in this video, check the overlay — the rail runs along the main rack and a dumbbell only fills a slot when its centre lands inside the main-rack polygon and projects into that slot's interval.`);
    } else if (heldTransitions === 0) {
      log.push(`Why no events: slot occupancy changed ${rawTransitions} time(s) but no slot stayed empty (or filled) for the full ${p.holdSeconds}s hold — every change was shorter than the hold or flickered back (people crossing in front of the rack occlude slots briefly and do this at busy times). Lower the hold in step 3 and re-run to test sensitivity.`);
    }
  } else if (scoredPlus === 0 && scoredMinus === 0 && unconfirmedCount === events.length) {
    log.push(`Why nothing scored: every confirmed slot flip lacked a carrying ${carrierMode === "person" ? "START/STOP" : "start/stop"} within ±${p.carryWindowSeconds}s of the slot starting to change, so all were rejected as noise (the 27 Nov rule). ${carryStartTotal + carryStopTotal === 0
      ? carrierMode === "dumbbell"
        ? "No carrying was detected at all in this run, and no person track ever appeared to confirm with. Person tracking is bundled and on by default — if step 1 does not show the person detector Ready, this run fell back to rack-only mode, where the only evidence is an out-of-rack equipment track held for the carry-hold, and cam04cctv-v1 misses many in-hand dumbbells (Python uses dumbbell-v3 for carrying). Reload the person model in step 1 and re-run."
        : "No carrying was detected at all in this run — no person was ever seen carrying inside a change window."
      : `Carrying was seen (${carryStartTotal} start(s), ${carryStopTotal} stop(s)) but never inside a slot-change window.`}`);
  } else if (scoredPlus === 0 && scoredMinus === 0 && pendingCount === events.length) {
    log.push(`Why nothing scored yet: ${pendingCount} take(s) were confirmed by carrying but are still inside the ${p.graceSeconds}s grace at the end of the video — PENDING, not missed. They score only on a return, or when the grace expires inside the analysed window.`);
  }
  const identityNote = identities.length > 0
    ? ` across ${trackStats.size} person track(s) → ${identities.length} identit${identities.length === 1 ? "y" : "ies"} after the ReID merge`
    : ` across ${trackStats.size} person track(s)`;
  log.push(`Done: ${scoredPlus} scored return(s), ${scoredMinus} missed, ${unconfirmedCount} unconfirmed (noise), ${inconclusiveCount} inconclusive, ${pendingCount} pending · net ${netPoints > 0 ? "+" : ""}${netPoints} pt(s)${identityNote}.`);

  return {
    frames, events,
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
