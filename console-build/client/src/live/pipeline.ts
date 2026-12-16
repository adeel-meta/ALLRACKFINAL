// Response contracts and geometry for calibration and drawing.
import type { SlotBox, SlotState } from "./physicalSlots";

export interface Det {
  identity?: string | null;
  x0: number; y0: number; x1: number; y1: number;
  conf: number;
  cls: string;
  trackId?: number | null;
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
  identity?: string | null;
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
  displayEquipment?: Array<{ det: Det; observedAt: number; stale: boolean }>;
  persons: TrackedPerson[];
  /** Raw person detections on native frames between tracking samples. */
  previewPeople?: Det[];
  carryingIds: number[];
  carrierMode: "person" | "dumbbell";
}

export interface LiveEvent {
  clip?: string;
  windows?: Array<{ start: number; end: number }>;
  t: number;
  confirmedAt?: number;
  /** A review suggestion is not a confirmed pickup or return. */
  suggestedKind?: "TAKE" | "RETURN";
  evidence?: "carrying" | "carrying-and-slot-crossing" | "rack-boundary-crossing"
    | "clip-start-observation" | "rack-departure-after-gap" | "slot-appearance-and-wrist"
    | "slot-appearance-only";
  holderTrackId?: number | null;
  pickupGroup?: number;
  kind: "TAKE" | "RETURN" | "MISSING" | "PENDING" | "UNCONFIRMED" | "INCONCLUSIVE";
  label: string;
  /** Occupancy around the event, retained as a diagnostic. */
  from: number;
  to: number;
  /** Physical slot index (0–31), or null when unknown. */
  slot: number | null;
  referencePockets?: number;
  trackId: number | null;
  /** Session person ID. Null means pending on assigned tracks. Scoring uses trackId. */
  identity?: string | null;
  suggestedMemberId?: number;
  takeId: number | null;
  durationSec: number | null;
  points: number;
  scored: boolean;
  confirmed: boolean;
  note: string;
  carryTime: number | null;
}

export interface TrackSummary {
  identity?: string | null;
  trackId: number;
  frames: number;
  firstT: number;
  lastT: number;
  carryingFrames: number;
  score: number;
  mirrorExcluded: number;
}

/** One session identity can cover several temporary tracks. */
export interface IdentitySummary {
  /** Stable P-number assigned during the session. */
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
  tracking?: {
    personUpdates: number;
    assignedBoxes: number;
    weakBoxes: number;
    unassignedBoxes: number;
    suppressedParts: number;
    deferredCrops: number;
    equipmentPasses: number;
    equipmentCacheHits?: number;
    motionCandidates?: number;
    framesByTargetFps?: Record<string, number>;
    possibleHandoffs: number;
    sessionLinks?: number;
    eventIdentityLinks?: number;
    ambiguousActorPairs?: number;
    handoffExamples: Array<{ t: number; previousId: number; nextId: number }>;
    stageSeconds: Record<string, number>;
  };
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
  cam04SlotAppearance?: {
    visibleSamples: number;
    sampleFps: number;
    changes: number;
    supportedInteractions: number;
    ambiguousInteractions: number;
  };
  memberRecognition?: {
    status: "ready" | "no-portraits" | "no-usable-portraits" | "models-unavailable";
    enrolledProfiles: number;
    suggestedEvents: number;
  };
}

export interface PipelineOutput {
  width?: number; height?: number; duration?: number; elapsedSeconds?: number; skipped?: number;
  analyzedFrames?: number;
  sampleCount?: number;
  physicalSlots?: SlotBox[];
  frames: FrameResult[];
  events: LiveEvent[];
  tracks: TrackSummary[];
  /** Resolved session identities in this report. */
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

export const NATIVE_W = 2560;
export const NATIVE_H = 1440;
export const RACK_MAIN: Array<[number, number]> = [[1870, 380], [2100, 370], [1950, 1440], [1570, 1440]];
export const RACK_CENTER: Array<[number, number]> = [[850, 1110], [880, 670], [1280, 660], [1310, 1110]];
export const MIRROR_POLY: Array<[number, number]> = [[0, 252], [397, 252], [397, 662], [0, 662]];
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

export const TRACK_COLORS = ["#5b83f5", "#0da678", "#f5a300", "#e5484d", "#0e9594", "#c2497c", "#7c5cd6", "#e07b1e", "#4a6fa5", "#8a6d1e"];
export function trackColor(id: number): string {
  return TRACK_COLORS[(Math.max(1, id) - 1) % TRACK_COLORS.length] ?? "#68779a";
}
