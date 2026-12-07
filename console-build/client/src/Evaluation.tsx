import { presentCapturedFrame } from "./live/preview";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { actionFields } from "@hatch/space-sdk/fields";
import { api } from "./api";
import type { Actions } from "../../server/src/actions";
import { downloadFile, fmtClock, toast, type State } from "./shared";
import {
MIRROR_POLY, NATIVE_H, NATIVE_W, RACK_CENTER, RACK_MAIN, computeSlotOccupancy, pointInPolygon, runBrowserPipeline, scalePoly, trackColor,
type Det, type FrameInput, type FrameResult, type LabZones, type LiveEvent, type PipelineOutput,
} from "./live/pipeline";
import {
CACHE_STAMP, CAM04_CLASSES, COCO_CLASSES, cacheGet, cachePut, createReidSession, createYoloSession,
fetchInParts, fetchWithProgress, inferenceMode, loadOrt, preprocess, reidEmbedding, runYolo, runYoloPrepared,
type ReidModel, type YoloModel,
} from "./live/ort";
// The operator's own trained weights, bundled with the console and served
// same-origin — they load automatically when this page opens; nobody has to
// find or pick a model file. Manual pickers remain only as an optional
// fallback for trying a different weights file. The rack weights are
// fetched as 8 MB parts and reassembled (see live/modelParts.ts): the
// single ~78 MB response gets dropped mid-transfer by the serving route.
import { CAM04_PART_URLS, CAM04_TOTAL_BYTES, PERSON_PART_URLS, PERSON_TOTAL_BYTES } from "./live/modelParts";
import reidModelUrl from "./assets/models/yolo26n-reid.onnx";

// Version-stamped IndexedDB keys (see CACHE_STAMP in live/ort.ts):
// a copy cached by an earlier broken build must never be served again.
const RACK_CACHE_KEY = `cam04cctv-v1::${CACHE_STAMP}`;
const PERSON_CACHE_KEY = `yolov8n-person::${CACHE_STAMP}`;
const REID_CACHE_KEY = `yolo26n-reid::${CACHE_STAMP}`;
const REID_TOTAL_BYTES = 9_873_245;

const FIELDS = actionFields<typeof Actions>();

type Verdict = "accepted" | "rejected" | "check";
type ModelStatus = "idle" | "loading" | "ready" | "error";

function seekVideo(v: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    if (Math.abs(v.currentTime - t) < 0.01 && v.readyState >= 2) { resolve(); return; }
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    const onSeeked = () => { v.removeEventListener("seeked", onSeeked); finish(); };
    v.addEventListener("seeked", onSeeked);
    v.currentTime = Math.max(0, Math.min(t, Math.max(0, (v.duration || t) - 0.05)));
    setTimeout(finish, 2500);
  });
}

/** Resolves once a video element has data for its current frame. */
function waitReady(v: HTMLVideoElement): Promise<void> {
  if (v.readyState >= 2) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; v.removeEventListener("loadeddata", finish); resolve(); } };
    v.addEventListener("loadeddata", finish);
    setTimeout(finish, 3000);
  });
}

function eventClipSpan(evt: LiveEvent, duration: number): { start: number; end: number } {
  // Show the actual carrying transition, rather than replaying the entire grace period.
  const moment = evt.kind === "MISSING" ? evt.t : (evt.carryTime ?? evt.t);
  return { start: Math.max(0, moment - 3), end: Math.min(duration, moment + 3) };
}

async function recordClipAt(
  video: HTMLVideoElement,
  vw: number,
  vh: number,
  start: number,
  end: number,
): Promise<Blob> {
  if (!Number.isFinite(end) || end <= start || vw <= 0 || vh <= 0) {
    throw new Error("The event is outside the loaded video's timeline.");
  }
  if (typeof MediaRecorder === "undefined") throw new Error("This browser cannot record event videos.");
  video.pause();
  await seekVideo(video, start);
  await waitReady(video);
  if (video.seeking || video.readyState < 2 || Math.abs(video.currentTime - start) > 0.15) {
    throw new Error("Could not reach the event's video frame. Retry saving the video.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.min(960, vw);
  canvas.height = Math.round(vh * canvas.width / vw);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not create the event video.");
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  const stream = canvas.captureStream(20);
  const mime = ["video/webm;codecs=vp8", "video/webm"].find((type) => MediaRecorder.isTypeSupported(type));
  if (!mime) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error("This browser cannot record WebM. Use Chrome or Edge.");
  }
  const muted = video.muted;
  const rate = video.playbackRate;
  let recorder: MediaRecorder | undefined;
  let frameId = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    video.muted = true;
    video.playbackRate = 1;
    const active = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2_500_000 });
    recorder = active;
    const chunks: Blob[] = [];
    active.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    const blob = await new Promise<Blob>((resolve, reject) => {
      active.onerror = () => reject(new Error("Event video recording failed. Retry saving it."));
      active.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
      timer = setTimeout(() => reject(new Error("Event video recording timed out. Keep the Lab open and retry.")), (end - start) * 1000 + 15000);
      const draw = () => {
        try {
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          if (video.currentTime >= end - 0.04 || video.ended) {
            video.pause();
            active.stop();
          } else {
            frameId = requestAnimationFrame(draw);
          }
        } catch (error) { reject(error); }
      };
      active.start(250);
      void video.play().then(() => { frameId = requestAnimationFrame(draw); }).catch(reject);
    });
    if (blob.size < 4) throw new Error("The event video is empty. Retry saving it.");
    return blob;
  } finally {
    if (timer) clearTimeout(timer);
    cancelAnimationFrame(frameId);
    video.pause();
    if (recorder && recorder.state !== "inactive") recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
    video.muted = muted;
    video.playbackRate = rate;
  }
}

function nearestFrame(frames: FrameResult[], t: number): FrameResult | null {
  let best: FrameResult | null = null;
  let bestD = 1.6;
  for (const frame of frames) {
    const d = Math.abs(frame.t - t);
    if (d < bestD) { bestD = d; best = frame; }
  }
  return best;
}

/** Plays the tested video once and burns the lab overlay plus event
 *  labels into a WebM the operator can download. */
async function recordMarkedVideo(
  video: HTMLVideoElement,
  overlay: HTMLCanvasElement,
  frames: FrameResult[],
  events: LiveEvent[],
  vw: number,
  vh: number,
  paint: (frame: FrameResult | null) => void,
  onProgress: (t: number, end: number) => void,
  shouldStop: () => boolean,
): Promise<Blob> {
  const lastT = frames.length ? frames[frames.length - 1]!.t : 0;
  const end = Math.min(Number.isFinite(video.duration) ? video.duration : lastT, Math.max(lastT + 0.4, 0.5));
  if (end <= 0 || vw <= 0 || vh <= 0) throw new Error("This run has no video to mark.");
  if (typeof MediaRecorder === "undefined") throw new Error("This browser cannot record a marked video.");
  const width = Math.min(1280, vw);
  const height = Math.round(vh * width / vw);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not create the marked video.");
  const stream = canvas.captureStream(15);
  const mime = ["video/webm;codecs=vp8", "video/webm"].find((type) => MediaRecorder.isTypeSupported(type));
  if (!mime) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error("This browser cannot record WebM. Use Chrome or Edge.");
  }
  video.pause();
  await seekVideo(video, 0);
  await waitReady(video);
  const muted = video.muted;
  const rate = video.playbackRate;
  let recorder: MediaRecorder | undefined;
  let frameId = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    video.muted = true;
    video.playbackRate = 1;
    const active = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3_500_000 });
    recorder = active;
    const chunks: Blob[] = [];
    active.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    const blob = await new Promise<Blob>((resolve, reject) => {
      active.onerror = () => reject(new Error("Marked video recording failed."));
      active.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
      timer = setTimeout(() => reject(new Error("Marked video recording timed out. Keep this tab open and try again.")), end * 1000 + 20000);
      const draw = () => {
        if (shouldStop()) { video.pause(); active.stop(); return; }
        const t = video.currentTime;
        try {
          paint(nearestFrame(frames, t));
          ctx.drawImage(video, 0, 0, width, height);
          if (overlay.width > 0 && overlay.height > 0) ctx.drawImage(overlay, 0, 0, width, height);
          const near = events.filter((event) => t >= event.t && t <= event.t + 2.2);
          ctx.fillStyle = "rgba(8,12,24,0.72)";
          ctx.fillRect(0, 0, width, Math.max(36, height * 0.07));
          ctx.fillStyle = "#fff";
          ctx.font = `700 ${Math.max(16, width / 48)}px Inter, sans-serif`;
          const banner = near.length
            ? near.map((event) => `${event.kind}${event.slot != null ? ` · slot ${event.slot + 1}` : ""}${event.identity ? ` · ${event.identity}` : event.trackId != null ? ` · T${event.trackId}` : ""}${event.scored ? ` · ${event.points > 0 ? "+" : ""}${event.points}` : ""}`).join("    ")
            : "Live Lab marks";
          ctx.fillText(`${fmtClock(t)}   ${banner}`, 14, Math.max(26, height * 0.045));
          onProgress(t, end);
          if (t >= end - 0.05 || video.ended) {
            video.pause();
            active.stop();
          } else {
            frameId = requestAnimationFrame(draw);
          }
        } catch (error) { reject(error instanceof Error ? error : new Error("Marked video recording failed.")); }
      };
      active.start(250);
      void video.play().then(() => { frameId = requestAnimationFrame(draw); }).catch(reject);
    });
    if (blob.size < 4) throw new Error("The marked video is empty. Try the download again.");
    return blob;
  } finally {
    if (timer) clearTimeout(timer);
    cancelAnimationFrame(frameId);
    video.pause();
    if (recorder && recorder.state !== "inactive") recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
    video.muted = muted;
    video.playbackRate = rate;
  }
}

function canSaveEvent(event: LiveEvent): boolean {
  return event.kind === "TAKE" || (event.scored && (event.kind === "RETURN" || event.kind === "MISSING"));
}

type EventSave = {
  request: Parameters<typeof api.pushLiveEvents>[0];
  ids: string[] | null;
  uploaded: Set<string>;
  clips: Map<string, Blob>;
};

// ---------- unchanged-frame skip (the "still too slow" fix) ----------
//
// After the pipelined-loop fix, the serial cost of a run is the
// model's own inference: a fixed-shape 640×640 fp32 graph (verified
// from the ONNX bytes — the input dims are literal 640s, not dynamic
// params, so a smaller tensor is not an option) on single-threaded
// WASM takes seconds per frame on a typical CPU, and neither
// threading (fatal in the operator's shell frame — see live/ort.ts)
// nor a smaller input is available. What IS available: not running
// the model on frames that are measurably the same picture as the
// previous analysed frame. A CCTV rack sits still for long stretches
// between samples; re-running the detector on an identical frame can
// only return the detections it already returned. The check is a
// 160×90 grayscale signature of the frame (drawn from the capture
// canvas the loop already holds — no extra seek, ~1 ms): if fewer
// than 1% of its pixels moved by more than 24 grey levels versus the
// previous ANALYSED frame's signature, the previous frame's
// detections are reused verbatim and the frame costs milliseconds.
// The threshold is deliberately conservative — a dumbbell lifted, a
// barbell moved, a person stepping into frame, even an auto-exposure
// shift all move far more than 1% of pixels at that scale, so real
// changes always run the model — and a real run is forced at least
// every 8 skips so a slow drift can never ride reused detections for
// more than a few seconds of video. Reuse is safe because the
// pipeline never mutates detection objects (verified in
// live/pipeline.ts: it only reads them). The reuse covers the
// person detector's boxes and ReID embeddings too: the signature
// spans the WHOLE frame, so a person stepping in, moving, or
// picking something up changes far more than the threshold and
// always triggers a real run of both models — the skip only fires
// on a genuinely still scene, where the previous frame's person
// boxes are the boxes this frame would produce anyway. (An earlier
// version disengaged the skip entirely while a person detector was
// loaded; that mattered when person detection was an optional
// extra — now that it is bundled and always on, disengaging would
// have disabled Fast scan permanently.)
const SIG_W = 160;
const SIG_H = 90;
const SIG_PIXELS = SIG_W * SIG_H;
const SIG_DIFF_T = 24;
const SIG_CHANGED_FRAC = 0.01;
const SIG_MAX_CONSEC_SKIPS = 8;

let sigCanvas: HTMLCanvasElement | null = null;

/** Cheap grayscale signature of a captured frame, or null if unavailable. */
function frameSignature(source: HTMLCanvasElement): Uint8Array | null {
  if (!sigCanvas) {
    sigCanvas = document.createElement("canvas");
    sigCanvas.width = SIG_W;
    sigCanvas.height = SIG_H;
  }
  const g = sigCanvas.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  g.drawImage(source, 0, 0, SIG_W, SIG_H);
  let data: Uint8ClampedArray;
  try {
    data = g.getImageData(0, 0, SIG_W, SIG_H).data;
  } catch { return null; }
  const sig = new Uint8Array(SIG_PIXELS);
  for (let i = 0; i < SIG_PIXELS; i++) {
    const r = data[i * 4] ?? 0;
    const gg = data[i * 4 + 1] ?? 0;
    const b = data[i * 4 + 2] ?? 0;
    sig[i] = (r * 77 + gg * 150 + b * 29) >> 8;
  }
  return sig;
}

/** Fraction of signature pixels whose grey level moved by more than SIG_DIFF_T. */
function signatureChange(a: Uint8Array, b: Uint8Array): number {
  let changed = 0;
  for (let i = 0; i < SIG_PIXELS; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d > SIG_DIFF_T || d < -SIG_DIFF_T) changed++;
  }
  return changed / SIG_PIXELS;
}

function eventChip(e: LiveEvent) {
  if (e.kind === "RETURN") return <span className="chip green">RETURN · re-racked</span>;
  if (e.kind === "MISSING") return <span className="chip red">MISSING · grace expired</span>;
  if (e.kind === "TAKE") return <span className="chip blue">TAKE · confirmed</span>;
  if (e.kind === "PENDING") return <span className="chip blue">PENDING · still open</span>;
  if (e.kind === "UNCONFIRMED") return <span className="chip amber">UNCONFIRMED · noise</span>;
  return <span className="chip amber">INCONCLUSIVE</span>;
}

/**
 * The 32-slot strip under the video (mirrors the strip
 * analyze_slots.py draws on its annotated frames): one cell per
 * calibrated rail slot — green = occupied, red = empty, amber = a
 * flip is pending (the slot's raw state disagrees with its
 * confirmed state and the hold is running). Numbered 0–31, near
 * end of the rail first.
 */
function SlotStrip({ frame }: { frame: FrameResult | null }) {
  const states = frame?.slotStates ?? [];
  const pending = frame?.slotPending ?? [];
  const occ = frame?.slotsOccupied ?? 0;
  return (
    <div style={{ marginTop: 10 }}>
      <div
        style={{ display: "flex", gap: 2 }}
        role="img"
        aria-label={frame ? `Rack slots: ${occ} of 32 occupied` : "Rack slots: no frame analysed yet"}
      >
        {Array.from({ length: 32 }, (_, i) => {
          const isOcc = states[i] ?? true;
          const isPending = pending[i] ?? false;
          const bg = isPending ? "var(--amber)" : isOcc ? "var(--green)" : "var(--red)";
          return (
            <span
              key={i}
              title={`Slot ${i} — ${isPending ? "flip pending (hold running)" : isOcc ? "occupied" : "empty"}`}
              style={{
                flex: 1, minWidth: 0, height: 24, borderRadius: 4, background: bg,
                color: isPending ? "#3d2c00" : "#fff", fontSize: 9.5, fontWeight: 700,
                display: "flex", alignItems: "center", justifyContent: "center",
                fontFamily: "var(--mono)", overflow: "hidden",
              }}
            >
              {i}
            </span>
          );
        })}
      </div>
      <p style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 600, marginTop: 5 }}>
        Slots {occ}/32 occupied · green occupied · red empty · amber flip pending (hold running) — events come from these slots, not the total count
      </p>
    </div>
  );
}

/**
 * Overlay identity labels from a finished run's ReID merge: raw
 * track id → "P2 · T9" text plus the identity's colour key (its
 * first track id), so every fragment of one merged person draws
 * in the same colour under the same P-number.
 */
function buildIdMap(out: PipelineOutput): Map<number, { text: string; colorId: number }> {
  const m = new Map<number, { text: string; colorId: number }>();
  for (const idn of out.identities) {
    const colorId = idn.trackIds[0] ?? 0;
    for (const tid of idn.trackIds) m.set(tid, { text: `${idn.identity} · T${tid}`, colorId });
  }
  return m;
}

function Timeline({ output, rackFull, onPick }: { output: PipelineOutput; rackFull: number; onPick: (frameIdx: number) => void }) {
  const frames = output.frames;
  const W = 560;
  const H = 190;
  const padL = 30;
  const padB = 22;
  const padT = 12;
  const t0 = frames[0]?.t ?? 0;
  const t1 = frames[frames.length - 1]?.t ?? 1;
  const counts = frames.map((f) => Math.max(f.rackRaw, f.rackDetected, f.rackCounted, f.slotsOccupied));
  const lo = Math.min(...counts, rackFull) - 2;
  const hi = Math.max(...counts, rackFull) + 1;
  const x = (t: number) => padL + ((t - t0) / Math.max(1, t1 - t0)) * (W - padL - 8);
  const y = (c: number) => padT + (1 - (c - lo) / Math.max(1, hi - lo)) * (H - padT - padB);
  const line = (get: (f: FrameResult) => number) => frames.map((f) => `${x(f.t).toFixed(1)},${y(get(f)).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Occupied-slots timeline from the browser run: bold line is the confirmed occupied-slot count the events come from; the total-count series (detected, counted, smoothed) are diagnostics">
      <line x1={padL} y1={y(rackFull)} x2={W - 8} y2={y(rackFull)} stroke="var(--amber)" strokeDasharray="5 4" strokeWidth="1.2" />
      <text x={W - 10} y={y(rackFull) - 5} textAnchor="end" fontSize="10" fontWeight="700" fill="var(--amber-dark)">FULL = {rackFull}</text>
      <polyline points={line((f) => f.rackRaw)} fill="none" stroke="var(--muted)" strokeWidth="1" opacity="0.45" />
      <polyline points={line((f) => f.rackDetected)} fill="none" stroke="var(--amber)" strokeWidth="1" strokeDasharray="3 4" opacity="0.65" />
      <polyline points={line((f) => f.rackCounted)} fill="none" stroke="var(--amber-dark)" strokeWidth="1.3" opacity="0.9" />
      <polyline points={line((f) => f.rackSmooth)} fill="none" stroke="var(--teal)" strokeWidth="1.4" opacity="0.8" />
      <polyline points={line((f) => f.slotsOccupied)} fill="none" stroke="var(--blue)" strokeWidth="2.2" />
      {output.events.map((e, i) => (
        <g key={i}>
          <line x1={x(e.t)} y1={padT} x2={x(e.t)} y2={H - padB} stroke={e.kind === "MISSING" ? "var(--red)" : e.kind === "RETURN" ? "var(--green)" : "var(--amber)"} strokeWidth="1.3" />
          <circle cx={x(e.t)} cy={y(e.to)} r="3.2" fill={e.kind === "MISSING" ? "var(--red)" : e.kind === "RETURN" ? "var(--green)" : "var(--amber)"} />
        </g>
      ))}
      {frames.map((f, i) => (
        <rect key={i} x={x(f.t) - 3} y={padT} width="6" height={H - padT - padB} fill="transparent"
          onClick={() => onPick(i)} style={{ cursor: "pointer" }}>
          <title>{`${fmtClock(f.t)} · slots ${f.slotsOccupied}/32 occupied · detected ${f.rackDetected} · counted ${f.rackCounted} · raw ${f.rackRaw} · held ${f.rackHeld} — tap to inspect this frame`}</title>
        </rect>
      ))}
      <text x={padL} y={H - 6} fontSize="10" fill="var(--muted)" fontWeight="600">{fmtClock(t0)}</text>
      <text x={W - 10} y={H - 6} textAnchor="end" fontSize="10" fill="var(--muted)" fontWeight="600">{fmtClock(t1)}</text>
    </svg>
  );
}

interface CsvCompare { name: string; samples: number; transitions: number; min: number; max: number }
function parseCompareCsv(text: string, fps: number): CsvCompare | { error: string } {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 3) return { error: "CSV has fewer than 3 rows." };
  const header = (lines[0] ?? "").toLowerCase().split(",").map((h) => h.trim());
  const hasHeader = header.some((h) => /[a-z]/.test(h));
  const col = (names: string[]) => header.findIndex((h) => names.includes(h));
  const smoothIdx = hasHeader ? col(["rack_smooth", "smooth", "smoothed"]) : -1;
  const rackIdx = hasHeader ? col(["rack", "count", "rack_count", "c"]) : 1;
  const idx = smoothIdx >= 0 ? smoothIdx : rackIdx;
  if (hasHeader && idx < 0) return { error: "No rack / rack_smooth column found in that CSV." };
  void fps;
  const counts: number[] = [];
  for (let i = hasHeader ? 1 : 0; i < lines.length; i++) {
    const v = Number((lines[i] ?? "").split(",")[idx]);
    if (Number.isFinite(v)) counts.push(Math.round(v));
  }
  if (counts.length < 2) return { error: "Could not parse at least 2 counts from that CSV." };
  let transitions = 0;
  for (let i = 1; i < counts.length; i++) if (counts[i] !== counts[i - 1]) transitions += 1;
  return { name: "", samples: counts.length, transitions, min: Math.min(...counts), max: Math.max(...counts) };
}

type Pt = [number, number];
type ZoneId = keyof LabZones;
const CALIB_KEY = "allrack-lab-calibration";
const ZONE_LABEL: Record<ZoneId, string> = {
  rackMain: "Main rack",
  rackCenter: "Centre rack",
  mirror: "Mirror",
};

function clonePoly(poly: readonly Pt[]): Pt[] {
  return poly.map(([x, y]) => [x, y]);
}

function defaultCalibration(): LabZones {
  return {
    rackMain: clonePoly(RACK_MAIN),
    rackCenter: clonePoly(RACK_CENTER),
    mirror: clonePoly(MIRROR_POLY),
  };
}

function isPoly(v: unknown): v is Pt[] {
  return Array.isArray(v) && v.every((p) => Array.isArray(p) && p.length >= 2 && typeof p[0] === "number" && typeof p[1] === "number" && Number.isFinite(p[0]) && Number.isFinite(p[1]));
}

function loadCalibration(): LabZones {
  try {
    const raw = localStorage.getItem(CALIB_KEY);
    if (!raw) return defaultCalibration();
    const v = JSON.parse(raw) as Partial<LabZones>;
    if (!isPoly(v.rackMain) || !isPoly(v.rackCenter) || !isPoly(v.mirror)) return defaultCalibration();
    return { rackMain: v.rackMain, rackCenter: v.rackCenter, mirror: v.mirror };
  } catch {
    return defaultCalibration();
  }
}

function readyZones(zones: LabZones): LabZones {
  return {
    rackMain: zones.rackMain.length >= 3 ? zones.rackMain : clonePoly(RACK_MAIN),
    rackCenter: zones.rackCenter.length >= 3 ? zones.rackCenter : clonePoly(RACK_CENTER),
    mirror: zones.mirror.length >= 3 ? zones.mirror : clonePoly(MIRROR_POLY),
  };
}

export function Evaluation({ state }: { state: State }) {
  const queryClient = useQueryClient();
  const settings = state.settings;

  // --- models ---
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ortRef = useRef<any>(null);
  const [rackStatus, setRackStatus] = useState<ModelStatus>("idle");
  const [rackInfo, setRackInfo] = useState("Loading automatically — cam04cctv-v1 ships with the console, so there is no model file to find or pick. Just add a video and test.");
  const rackModelRef = useRef<YoloModel | null>(null);
  const [personStatus, setPersonStatus] = useState<ModelStatus>("idle");
  const [personInfo, setPersonInfo] = useState("Loading automatically — yolov8n.onnx (COCO — the same person model analyze_segment.py loads) ships with the console, so person tracking and carrying attribution are on by default. Nothing to pick.");
  const personModelRef = useRef<YoloModel | null>(null);
  const [reidStatus, setReidStatus] = useState<ModelStatus>("idle");
  const [reidInfo, setReidInfo] = useState("Loading automatically — yolo26n-reid.onnx (9.9 MB) ships with the console and adds appearance matching so a track keeps its ID across occlusions.");
  const reidModelRef = useRef<ReidModel | null>(null);
  const [loadPct, setLoadPct] = useState<number | null>(null);
  const rackFileRef = useRef<HTMLInputElement>(null);
  const personFileRef = useRef<HTMLInputElement>(null);
  const reidFileRef = useRef<HTMLInputElement>(null);

  // --- video ---
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoName, setVideoName] = useState("");
  const [videoMeta, setVideoMeta] = useState<{ dur: number; w: number; h: number } | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const livePreviewRef = useRef<HTMLCanvasElement>(null);
  const calibFileRef = useRef<HTMLInputElement>(null);
  const [calib, setCalib] = useState<LabZones>(loadCalibration);
  const [editing, setEditing] = useState(false);
  const [activeZone, setActiveZone] = useState<ZoneId>("rackMain");
  const calibRef = useRef(calib);
  calibRef.current = calib;
  const dragRef = useRef<{ zone: ZoneId; index: number } | null>(null);
  // Decode into two ping-pong capture canvases. The live preview copies
  // the analyzed buffer before it is reused; the visible video decoder
  // is reserved for review and export and never gates live updates.
  const captureVideoRef = useRef<HTMLVideoElement>(null);
  const capCanvasesRef = useRef<Array<HTMLCanvasElement | null>>([null, null]);

  // --- run params (defaults mirror Settings + analyze_segment.py) ---
  const [full, setFull] = useState(32);
  const [hold, setHold] = useState(10);
  const [grace, setGrace] = useState(300);
  const [carryWindow, setCarryWindow] = useState(5);
  const [carryHold, setCarryHold] = useState(3);
  // Default sample rate is 1 fps (was 2): the pipeline's hold and
  // carry-hold rules are time-based — pipeline.ts converts seconds to
  // samples with the run's fps — so 1 fps keeps the same scoring
  // windows while halving the frames the model must run on. The
  // operator can raise it back to 2 (Python sampled ≈2.38) for a
  // closer match to the offline runs, at roughly double the time.
  const [sampleFps, setSampleFps] = useState(1);
  // Skip-unchanged is ON by default: on a typical CPU it is the
  // difference between a several-minute run and a watchable one
  // whenever the rack sits still between samples (see frameSignature).
  const [skipUnchanged, setSkipUnchanged] = useState(true);
  const [rackConf, setRackConf] = useState(0.25);
  const [personConf, setPersonConf] = useState(0.4);
  // No analysis-window setting: a run always covers the whole video,
  // start to finish. The old start/length window (default 60 s) is
  // deleted at the operator's direction — it silently truncated runs,
  // so a 3:46 test video produced results for 0:00–1:00 only and the
  // rest of the video was never analysed.

  useEffect(() => {
    if (settings) { setFull(settings.rackFull); setHold(settings.holdSeconds); setGrace(settings.graceSeconds); }
  }, [settings]);

  // --- processing ---
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; t: number; perFrameSec: number | null; etaSec: number | null; skipped: number } | null>(null);
  const stopRef = useRef(false);
  const runStartRef = useRef(0);
  // Pace measured on this machine during the latest run (s/frame),
  // kept so the page can estimate a window's cost BEFORE the operator
  // commits to it — the number that was missing when a 2-minute
  // window silently meant a 15-minute wait.
  const paceRef = useRef<number | null>(null);
  const [lastPace, setLastPace] = useState<number | null>(null);
  const runModeRef = useRef<ReturnType<typeof inferenceMode>>("pending");
  const inputsRef = useRef<FrameInput[]>([]);
  const [liveFrame, setLiveFrame] = useState<FrameResult | null>(null);
  const [output, setOutput] = useState<PipelineOutput | null>(null);
  const [runNote, setRunNote] = useState("");

  // --- review ---
  const [selFrame, setSelFrame] = useState(0);
  const [verdicts, setVerdicts] = useState<Record<number, Verdict>>({});
  const [humanCounts, setHumanCounts] = useState<Record<number, string>>({});
  const [showBoxes, setShowBoxes] = useState(true);
  const [showZones, setShowZones] = useState(true);
  const [savedRunId, setSavedRunId] = useState<number | null>(null);
  const [pushedLive, setPushedLive] = useState(false);
  const [clipRecordLabel, setClipRecordLabel] = useState("");
  const [eventSaveError, setEventSaveError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportLabel, setExportLabel] = useState("");
  const exportStopRef = useRef(false);
  const eventSaveRef = useRef<EventSave | null>(null);
  const [compare, setCompare] = useState<CsvCompare | null>(null);
  const csvRef = useRef<HTMLInputElement>(null);

  const ensureOrt = async () => {
    if (!ortRef.current) ortRef.current = await loadOrt();
    return ortRef.current;
  };

  const loadRackFromBuffer = async (buf: ArrayBuffer, label: string) => {
    const ort = await ensureOrt();
    const model = await createYoloSession(ort, buf, CAM04_CLASSES, label);
    rackModelRef.current = model;
    setRackStatus("ready");
    const mode = inferenceMode();
    const modeText = mode === "native"
      ? "Inference runs in the local native CPU service using the same model weights."
      : mode === "mixed"
        ? "Inference uses the local native CPU service with browser fallback for some models."
        : mode === "worker"
      ? "Inference runs on this device (WASM) in a background worker — the console stays responsive while it works."
      : mode === "main-thread"
        ? "Inference runs on this device (WASM) on the main thread — inside this console's sandboxed frame the background worker cannot start (it stalls session creation there), so it is not used; the page pauses briefly on each frame, but runs complete normally."
        : "Inference runs on this device (WASM).";
    setRackInfo(`Ready · ${label} · input ${model.inputSize}×${model.inputSize} · classes: dumbbell / weight_plate / barbell · val mAP50 0.982 (26 Nov retrain). Dumbbells and barbells are scored as ONE equipment pool — type and weight don't matter. ${modeText}`);
    toast("Rack model loaded — cam04cctv-v1 is ready to run on your video.");
  };

  const onRackFile = async (f: File | undefined) => {
    if (!f) return;
    setRackStatus("loading");
    setRackInfo(`Reading ${f.name} (${(f.size / 1_000_000).toFixed(1)} MB) from this device…`);
    try {
      const buf = await f.arrayBuffer();
      // Session-only: a hand-picked file never overwrites the bundled
      // weights in the cache, so the next visit auto-loads cam04cctv-v1 again.
      await loadRackFromBuffer(buf, f.name);
    } catch (e) {
      setRackStatus("error");
      setRackInfo(e instanceof Error ? e.message : "That file could not be loaded as an ONNX model.");
    }
  };

  const loadRackBundled = async (fresh = false) => {
    setRackStatus("loading");
    try {
      if (!fresh) {
        const cached = await cacheGet(RACK_CACHE_KEY);
        if (cached && cached.byteLength === CAM04_TOTAL_BYTES) {
          try {
            setRackInfo("Found the model in this browser's cache — loading it without a download.");
            await loadRackFromBuffer(cached, "cam04cctv-v1.onnx (cached)");
            return;
          } catch {
            // A cached copy that will not open as a session must not block
            // the page — fall through and download a fresh copy instead.
            setRackStatus("loading");
          }
        }
      }
      setRackInfo("Downloading the bundled cam04cctv-v1.onnx (~78 MB, in 11 small parts) from this console — this happens once, then it is cached in this browser and later opens are instant.");
      const buf = await fetchInParts(CAM04_PART_URLS, CAM04_TOTAL_BYTES, (pct) => setLoadPct(pct));
      setLoadPct(null);
      await cachePut(RACK_CACHE_KEY, buf.slice(0));
      await loadRackFromBuffer(buf, "cam04cctv-v1.onnx (bundled with the console)");
    } catch (e) {
      setLoadPct(null);
      setRackStatus("error");
      setRackInfo(`The bundled copy could not be loaded (${e instanceof Error ? e.message : "download failed"}). Press “Reload bundled model” to retry with a fresh download. Only if you want to test a different weights file, use the optional picker below.`);
    }
  };

  const loadPersonFromBuffer = async (buf: ArrayBuffer, label: string) => {
    const ort = await ensureOrt();
    const model = await createYoloSession(ort, buf, COCO_CLASSES, label);
    personModelRef.current = model;
    setPersonStatus("ready");
    setPersonInfo(`Ready · ${label} · COCO person class at conf ${personConf} · mirror exclusion on. Person tracks now drive carrying attribution, like the Python pipeline — on by default, no file to pick.`);
    toast("Person model ready — person tracking is on for every run.");
  };

  const loadPersonBundled = async (fresh = false) => {
    setPersonStatus("loading");
    try {
      if (!fresh) {
        const cached = await cacheGet(PERSON_CACHE_KEY);
        if (cached && cached.byteLength === PERSON_TOTAL_BYTES) {
          try {
            await loadPersonFromBuffer(cached, "yolov8n.onnx (cached)");
            return;
          } catch {
            // Same self-heal as the other loaders: a cached copy that
            // will not open falls through to a fresh download.
            setPersonStatus("loading");
          }
        }
      }
      setPersonInfo("Downloading the bundled yolov8n.onnx (~12.8 MB, in 2 small parts) from this console — the same person model analyze_segment.py loads, exported to ONNX and shipped with the console so person tracking works out of the box. Cached after this first download.");
      const buf = await fetchInParts(PERSON_PART_URLS, PERSON_TOTAL_BYTES, () => {});
      await cachePut(PERSON_CACHE_KEY, buf.slice(0));
      await loadPersonFromBuffer(buf, "yolov8n.onnx (bundled with the console)");
    } catch (e) {
      setPersonStatus("error");
      setPersonInfo(`The bundled person model could not be loaded (${e instanceof Error ? e.message : "download failed"}). Press “Reload bundled person model” to retry with a fresh download. Until it loads, runs fall back to rack-only mode — carrying evidence is then just out-of-rack equipment tracks, which miss many real carries. That weak fallback is exactly why person tracking ships bundled and on by default.`);
    }
  };

  const onPersonFile = async (f: File | undefined) => {
    if (!f) return;
    setPersonStatus("loading");
    try {
      const buf = await f.arrayBuffer();
      // Session-only override, same rule as the other pickers: a
      // hand-picked file never replaces the bundled weights in the
      // cache, so the next visit auto-loads yolov8n again.
      await loadPersonFromBuffer(buf, f.name);
    } catch (e) {
      setPersonStatus("error");
      setPersonInfo(e instanceof Error ? e.message : "That file could not be loaded as a COCO YOLO ONNX model.");
    }
  };

  const loadReidFromBuffer = async (buf: ArrayBuffer, label: string) => {
    const ort = await ensureOrt();
    const model = await createReidSession(ort, buf);
    reidModelRef.current = model;
    setReidStatus("ready");
    setReidInfo(`Ready · ${label} · embeddings ${model.width}×${model.height} — IoU + cosine matching is on (browser port of BoT-SORT+ReID), and after every run, tracks whose ReID galleries match at cosine ≥ 0.60 are merged into one identity (P1, P2, …) — the post-hoc merge from reid_pipeline.py, so a person split by an occlusion reads as one person.`);
  };

  const loadReidBundled = async (fresh = false) => {
    setReidStatus("loading");
    try {
      if (!fresh) {
        const cached = await cacheGet(REID_CACHE_KEY);
        if (cached && cached.byteLength === REID_TOTAL_BYTES) {
          try {
            await loadReidFromBuffer(cached, "yolo26n-reid.onnx (cached)");
            return;
          } catch {
            // Same self-heal as the rack loader: a cached copy that
            // will not open (e.g. wrong bytes cached by an earlier
            // broken build) falls through to a fresh download
            // instead of failing every visit identically.
            setReidStatus("loading");
          }
        }
      }
      let buf: ArrayBuffer | null = null;
      let lastErr: unknown = null;
      for (let attempt = 0; attempt < 3 && !buf; attempt++) {
        try {
          const b = await fetchWithProgress(reidModelUrl, () => {});
          if (b.byteLength !== REID_TOTAL_BYTES) {
            throw new Error(`download was incomplete — received ${b.byteLength} of ${REID_TOTAL_BYTES} bytes`);
          }
          buf = b;
        } catch (e) {
          lastErr = e;
          if (attempt < 2) await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        }
      }
      if (!buf) throw lastErr instanceof Error ? lastErr : new Error("Bundled ReID download failed.");
      await cachePut(REID_CACHE_KEY, buf.slice(0));
      await loadReidFromBuffer(buf, "yolo26n-reid.onnx (bundled with the console)");
    } catch (e) {
      setReidStatus("error");
      setReidInfo(`${e instanceof Error ? e.message : "Bundled ReID load failed."} Press “Reload bundled ReID” to retry with a fresh download — ReID is an enhancement, the lab still runs without it.`);
    }
  };

  const onReidFile = async (f: File | undefined) => {
    if (!f) return;
    setReidStatus("loading");
    try {
      const buf = await f.arrayBuffer();
      // Session-only, same rule as the rack picker: never replaces the
      // bundled weights in the cache.
      await loadReidFromBuffer(buf, f.name);
      toast("ReID model loaded — track IDs will persist across occlusions by appearance.");
    } catch (e) {
      setReidStatus("error");
      setReidInfo(e instanceof Error ? e.message : "That file could not be loaded as a ReID ONNX model.");
    }
  };

  // Auto-load the bundled weights as soon as the page opens — the operator
  // only ever picks a video. Runs once per mount; IndexedDB makes later
  // opens instant. The loads run SEQUENTIALLY (rack first — it also
  // warms the ONNX Runtime — then the person detector, then ReID):
  // firing ~103 MB of downloads at once over a weak connection made
  // them fail together.
  const autoLoadRef = useRef(false);
  useEffect(() => {
    if (autoLoadRef.current) return;
    autoLoadRef.current = true;
    void (async () => {
      await loadRackBundled();
      await loadPersonBundled();
      await loadReidBundled();
    })();
    // Loaders are stable closures over refs/setState; run once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onVideo = (f: File | undefined) => {
    if (!f) return;
    if (processing || pushLive.isPending || (eventSaveRef.current && !pushedLive)) {
      toast("Finish saving the current event videos before loading another video.");
      return;
    }
    eventSaveRef.current = null;
    setEventSaveError("");
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoUrl(URL.createObjectURL(f));
    setVideoName(f.name);
    setVideoMeta(null);
    setOutput(null);
    setLiveFrame(null);
    if (livePreviewRef.current) livePreviewRef.current.width = 0;
    if (overlayRef.current) overlayRef.current.width = 0;
    setSavedRunId(null);
    setPushedLive(false);
    setVerdicts({});
  };

  // ---------- overlay ----------
  // Identity labels for inspected frames: once a run has finished,
  // its post-run ReID merge maps raw track IDs to identities, and
  // the overlay draws merged fragments in the identity's colour
  // under its P-number. During a live run there is no merge yet,
  // so previews keep the raw Track N labels.
  const idMap = useMemo(() => (output ? buildIdMap(output) : new Map<number, { text: string; colorId: number }>()), [output]);

  const drawOverlay = (frame: FrameResult | null, vw: number, vh: number, idLabels?: Map<number, { text: string; colorId: number }>, forceMarks = false) => {
    const c = overlayRef.current;
    if (!c) return;
    if (c.width !== vw) c.width = vw;
    if (c.height !== vh) c.height = vh;
    const g = c.getContext("2d");
    if (!g) return;
    g.clearRect(0, 0, vw, vh);
    const lw = Math.max(2, vw / 640);
    const zones = calibRef.current;
    const mainScaled = scalePoly(readyZones(zones).rackMain, vw, vh);
    const centerScaled = scalePoly(readyZones(zones).rackCenter, vw, vh);
    if (showZones || editing || forceMarks) {
      const drawPoly = (poly: Array<[number, number]>, stroke: string, fill: string, label: string, active: boolean) => {
        if (!poly.length) return;
        const pts = scalePoly(poly, vw, vh);
        g.beginPath();
        pts.forEach(([px, py], i) => { if (i === 0) g.moveTo(px, py); else g.lineTo(px, py); });
        if (poly.length >= 3) g.closePath();
        if (poly.length >= 3) { g.fillStyle = fill; g.fill(); }
        g.strokeStyle = stroke;
        g.lineWidth = active ? lw * 1.8 : lw;
        g.setLineDash(active ? [] : [10, 7]);
        g.stroke();
        g.setLineDash([]);
        const first = pts[0];
        if (first) {
          g.font = `700 ${Math.max(13, vw / 90)}px Inter, sans-serif`;
          g.fillStyle = stroke;
          g.fillText(label, first[0] + 8, Math.max(18, first[1] - 8));
        }
        if (editing) {
          const r = Math.max(7, vw / 180);
          for (const [px, py] of pts) {
            g.beginPath();
            g.arc(px, py, r, 0, Math.PI * 2);
            g.fillStyle = stroke;
            g.fill();
          }
        }
      };
      drawPoly(zones.rackMain, "#f5a300", "rgba(245,163,0,0.10)", "RACK · MAIN", activeZone === "rackMain");
      drawPoly(zones.rackCenter, "#f5a300", "rgba(245,163,0,0.10)", "RACK · CENTRE", activeZone === "rackCenter");
      drawPoly(zones.mirror, "#e5484d", "rgba(229,72,77,0.12)", "MIRROR · EXCLUDED", activeZone === "mirror");
    }
    if (!frame || (!showBoxes && !forceMarks)) return;
    const fs = Math.max(13, vw / 85);
    for (const d of frame.equipment) {
      const cx = (d.x0 + d.x1) / 2;
      const cy = (d.y0 + d.y1) / 2;
      const inR = pointInPolygon(cx, cy, mainScaled) || pointInPolygon(cx, cy, centerScaled);
      g.strokeStyle = inR ? "#b6f09c" : "#ffb020";
      g.lineWidth = lw * 0.8;
      g.strokeRect(d.x0, d.y0, d.x1 - d.x0, d.y1 - d.y0);
      g.font = `600 ${fs * 0.8}px JetBrains Mono, monospace`;
      g.fillStyle = inR ? "#b6f09c" : "#ffb020";
      g.fillText(`${d.cls === "barbell" ? "barbell " : ""}${Math.round(d.conf * 100)}%`, d.x0, Math.max(fs, d.y0 - 4));
    }
    for (const pr of frame.persons) {
      const mapped = idLabels?.get(pr.trackId);
      const col = trackColor(mapped?.colorId ?? pr.trackId);
      g.strokeStyle = col;
      g.lineWidth = lw * 1.2;
      g.strokeRect(pr.box[0], pr.box[1], pr.box[2] - pr.box[0], pr.box[3] - pr.box[1]);
      g.font = `800 ${fs}px Inter, sans-serif`;
      const base = mapped?.text ?? `Track ${pr.trackId}`;
      const label = pr.carrying ? `${base} · CARRYING` : base;
      const tw = g.measureText(label).width + 14;
      g.fillStyle = col;
      g.fillRect(pr.box[0], Math.max(0, pr.box[1] - fs - 10), tw, fs + 8);
      g.fillStyle = "#fff";
      g.fillText(label, pr.box[0] + 7, Math.max(fs, pr.box[1] - 6));
    }
  };

  // ---------- live inference ----------
  const saveLive = useMutation({
    mutationFn: async (args: Parameters<typeof api.saveLiveRun>[0]) => await api.saveLiveRun(args),
    onSuccess: (d) => {
      setSavedRunId(d.runId);
      void queryClient.invalidateQueries({ queryKey: ["state"] });
    },
    onError: (e) => toast(e instanceof Error ? e.message : "Could not save this run to the console."),
  });

  const pushLive = useMutation({
    mutationFn: async (completedRun: PipelineOutput | undefined) => {
      const run = completedRun ?? output;
      const video = captureVideoRef.current;
      if (!run || !videoMeta || !video) throw new Error("Keep the analysed video loaded to save event videos.");
      setEventSaveError("");
      if (!eventSaveRef.current) {
        const events = run.events
          .filter((event, index) => canSaveEvent(event) && (completedRun || (verdicts[index] ?? "accepted") !== "rejected"))
          .map((event) => {
            const span = eventClipSpan(event, videoMeta.dur);
            return {
              t: event.t, kind: event.kind as "TAKE" | "RETURN" | "MISSING",
              trackId: event.trackId, identity: event.identity ?? null,
              durationSec: event.durationSec, points: event.points,
              slot: event.slot, carryTime: event.carryTime,
              clipStart: span.start, clipEnd: span.end,
            };
          });
        if (!events.length) throw new Error("No TAKE, RETURN or MISSING events to save.");
        eventSaveRef.current = {
          request: { requestId: crypto.randomUUID(), videoName, events },
          ids: null, uploaded: new Set(), clips: new Map(),
        };
      }
      const save = eventSaveRef.current;
      if (!save.ids) {
        const result = await api.pushLiveEvents(save.request);
        if (result.ids.length !== save.request.events.length) throw new Error("Incomplete event save. Retry saving the videos.");
        save.ids = result.ids;
      }
      for (let index = 0; index < save.ids.length; index++) {
        const id = save.ids[index];
        const event = save.request.events[index];
        if (!id || !event) throw new Error("The event and video records do not match.");
        if (save.uploaded.has(id)) continue;
        setClipRecordLabel(`Saving event video ${index + 1}/${save.ids.length} — keep this tab open`);
        let clip = save.clips.get(id);
        if (!clip) {
          clip = await recordClipAt(video, videoMeta.w, videoMeta.h, event.clipStart!, event.clipEnd!);
          save.clips.set(id, clip);
        }
        const response = await fetch(`./clips/${id}`, {
          method: "POST", body: clip, headers: { "Content-Type": "video/webm" },
          signal: AbortSignal.timeout(60000),
        });
        if (!response.ok) throw new Error(`Video for ${id} was not saved (HTTP ${response.status}). Retry below.`);
        const receipt = await response.json();
        if (receipt.ok !== true || receipt.clip !== `${id}.webm`) throw new Error(`Video save for ${id} was not acknowledged. Retry below.`);
        const stored = await fetch(`./clips/${id}.webm`, {
          method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(10000),
        });
        if (!stored.ok || !stored.headers.get("content-type")?.startsWith("video/webm")) {
          throw new Error(`Saved video for ${id} could not be retrieved. Retry below.`);
        }
        save.uploaded.add(id);
        save.clips.delete(id);
      }
      return { created: save.ids.length };
    },
    onSuccess: (result) => {
      setPushedLive(true);
      setEventSaveError("");
      toast(`${result.created} event(s) saved with video. Review them in the Event Log.`);
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : "Could not save event videos.";
      setEventSaveError(message);
      toast(message);
    },
    onSettled: () => {
      setClipRecordLabel("");
      void queryClient.invalidateQueries({ queryKey: ["state"] });
    },
  });

  const runInference = async () => {
    if (pushLive.isPending || (eventSaveRef.current && !pushedLive)) {
      toast("Finish saving the event videos before starting another run.");
      return;
    }
    eventSaveRef.current = null;
    setEventSaveError("");
    const rack = rackModelRef.current;
    const v = videoRef.current;
    if (!rack || !v || !videoMeta) { toast("Load the rack model and a video first."); return; }
    const ort = ortRef.current;
    if (!ort) { toast("ONNX Runtime is not ready yet."); return; }
    stopRef.current = false;
    runModeRef.current = inferenceMode();
    setProcessing(true);
    setLiveFrame(null);
    if (livePreviewRef.current) {
      livePreviewRef.current.width = videoMeta.w;
      livePreviewRef.current.height = videoMeta.h;
    }
    drawOverlay(null, videoMeta.w, videoMeta.h);
    setOutput(null);
    setVerdicts({});
    setSavedRunId(null);
    setPushedLive(false);
    let completed = false;
    try {
      v.pause();
      const hv = captureVideoRef.current;
      if (!hv) throw new Error("Capture video element unavailable in this browser.");
      const vw = videoMeta.w;
      const vh = videoMeta.h;
      // Two ping-pong capture canvases (see captureVideoRef above):
      // frame i+1 is captured into one while frame i's canvas is
      // still being read by the person model / ReID step.
      const caps = capCanvasesRef.current.map((existing, k) => {
        const c = existing ?? document.createElement("canvas");
        c.width = vw;
        c.height = vh;
        capCanvasesRef.current[k] = c;
        return c;
      });
      const capCtx = caps.map((c) => c.getContext("2d", { willReadFrequently: true }));
      if (!capCtx[0] || !capCtx[1]) throw new Error("Canvas capture unavailable in this browser.");
      const start = 0;
      const end = videoMeta.dur;
      const step = 1 / Math.max(0.5, sampleFps);
      const times: number[] = [];
      for (let t = start; t < end; t += step) times.push(Math.round(t * 100) / 100);
      const inputs: FrameInput[] = [];
      const embeddings: Array<Array<Float32Array | null>> = [];
      runStartRef.current = performance.now();
      setProgress({ done: 0, total: times.length, t: start, perFrameSec: null, etaSec: null, skipped: 0 });
      await waitReady(hv);
      // Capture the next sample while the current sample runs inference.
      // Check the image signature before building any model input.
      type Prepared = { t: number; cap: HTMLCanvasElement };
      const prepareFrame = async (idx: number): Promise<Prepared> => {
        const t = times[idx] ?? start;
        const cap = caps[idx % 2] ?? caps[0];
        const g = capCtx[idx % 2] ?? capCtx[0];
        if (!cap || !g) throw new Error("Canvas capture unavailable in this browser.");
        await seekVideo(hv, t);
        g.drawImage(hv, 0, 0, vw, vh);
        return { t, cap };
      };
      // Unchanged-frame skip state (see frameSignature above): the
      // previous ANALYSED frame's signature and detections. A frame
      // whose signature matches reuses those detections instead of
      // paying seconds of inference for the same picture again.
      let prevSig: Uint8Array | null = null;
      let prevAll: Det[] | null = null;
      let prevPersons: Det[] | null = null;
      let prevEmbs: Array<Float32Array | null> = [];
      let consecSkips = 0;
      let skippedCount = 0;
      let prepared: Prepared | null = times.length > 0 ? await prepareFrame(0) : null;
      for (let i = 0; i < times.length; i++) {
        if (stopRef.current) { setRunNote(`Stopped by operator after ${i} of ${times.length} sampled frames — partial frames were discarded, nothing was scored.`); break; }
        const cur = prepared;
        if (!cur) break;
        const t = cur.t;
        const cap = cur.cap;
        // The signature comes from the capture canvas this frame was
        // already drawn into — no extra seek or capture. It spans
        // the whole frame, so it covers the person detector too:
        // a skipped frame reuses the previous frame's person boxes
        // and embeddings along with its equipment detections.
        const sig = skipUnchanged ? frameSignature(cap) : null;
        const changeFrac = sig !== null && prevSig !== null ? signatureChange(sig, prevSig) : null;
        let nextPromise: Promise<Prepared> | null = null;
        let all: Det[];
        let frameReused = false;
        if (prevAll !== null && changeFrac !== null && changeFrac < SIG_CHANGED_FRAC && consecSkips < SIG_MAX_CONSEC_SKIPS) {
          // Same picture as the previous analysed frame: reuse its
          // detections (person boxes + embeddings are reused below).
          // Skipped frames don't need a model tensor.
          all = prevAll;
          frameReused = true;
          skippedCount++;
          consecSkips++;
          nextPromise = i + 1 < times.length && !stopRef.current ? prepareFrame(i + 1) : null;
          nextPromise?.catch(() => {});
        } else {
          const rackInput = preprocess(ort, cap, rack);
          nextPromise = i + 1 < times.length && !stopRef.current ? prepareFrame(i + 1) : null;
          // If the loop ends before the lookahead is consumed, its
          // late rejection must not surface as unhandled.
          nextPromise?.catch(() => {});
          all = await runYoloPrepared(ort, rack, rackInput, vw, vh, Math.min(rackConf, 0.25), null);
          if (sig !== null) { prevSig = sig; consecSkips = 0; }
          prevAll = all;
        }
        const dumbbells = all.filter((d) => d.cls === "dumbbell" && d.conf >= rackConf);
        // Barbells join the SAME equipment pool as dumbbells — the
        // pipeline counts, tracks and scores them identically.
        const barbellDets = all.filter((d) => d.cls === "barbell" && d.conf >= rackConf);
        const plates = all.filter((d) => d.cls === "weight_plate").length;
        const barbells = barbellDets.length;
        let persons: FrameInput["persons"] = [];
        let frameEmbs: Array<Float32Array | null> = [];
        const pm = personModelRef.current;
        if (frameReused && prevPersons !== null) {
          // Skipped frame: the whole-frame signature matched, so the
          // previous analysed frame's person boxes and embeddings
          // are this frame's too (see frameSignature).
          persons = prevPersons;
          frameEmbs = prevEmbs;
        } else if (pm) {
          persons = await runYolo(ort, pm, cap, personConf, new Set(["person"]));
          const rm = reidModelRef.current;
          for (const pd of persons) {
            frameEmbs.push(rm ? await reidEmbedding(ort, rm, cap, [pd.x0, pd.y0, pd.x1, pd.y1]) : null);
          }
          prevPersons = persons;
          prevEmbs = frameEmbs;
        }
        inputs.push({ t, dumbbells, barbellDets, persons, plates, barbells });
        embeddings.push(frameEmbs);
        // Paint this analyzed sample directly, including the final sample.
        // Copy before the next iteration can reuse this capture buffer.
        const livePreview = livePreviewRef.current;
        if (livePreview) {
          const inRackDetected = [...dumbbells, ...barbellDets].filter((d) => {
            const cx = (d.x0 + d.x1) / 2; const cy = (d.y0 + d.y1) / 2;
            const zones = readyZones(calibRef.current);
            return pointInPolygon(cx, cy, scalePoly(zones.rackMain, vw, vh)) || pointInPolygon(cx, cy, scalePoly(zones.rackCenter, vw, vh));
          }).length;
          // Preview slot strip: RAW per-slot occupancy for this frame
          // (the confirmed states + holds are computed by the pipeline
          // when the run finishes; the strip below the video reads
          // these fields either way).
          const previewSlots = computeSlotOccupancy(
            dumbbells,
            persons.map((pd) => [pd.x0, pd.y0, pd.x1, pd.y1] as [number, number, number, number]),
            vw, vh,
            readyZones(calibRef.current),
          );
          const preview: FrameResult = {
            t, rackRaw: Math.min(full, inRackDetected), rackDetected: inRackDetected, rackCounted: inRackDetected,
            rackSmooth: 0, rackHeld: 0,
            slotsOccupied: previewSlots.filter(Boolean).length, slotStates: previewSlots, slotPending: previewSlots.map(() => false),
            dumbbells, barbellDets, equipment: [...dumbbells, ...barbellDets],
            persons: persons.map((pd, k) => ({ trackId: k + 1, box: [pd.x0, pd.y0, pd.x1, pd.y1] as [number, number, number, number], cx: (pd.x0 + pd.x1) / 2, cy: (pd.y0 + pd.y1) / 2, carrying: false })),
            carryingIds: [], carrierMode: pm ? "person" : "dumbbell",
          };
          preview.rackSmooth = preview.rackRaw;
          preview.rackHeld = preview.rackRaw;
          presentCapturedFrame(livePreview, cap, () => {
            setLiveFrame(preview);
            drawOverlay(preview, vw, vh);
          });
        }
        runModeRef.current = inferenceMode();
        const elapsedSec = (performance.now() - runStartRef.current) / 1000;
        const perFrame = elapsedSec / (i + 1);
        paceRef.current = perFrame;
        setProgress({
          done: i + 1, total: times.length, t,
          perFrameSec: Math.round(perFrame * 10) / 10,
          etaSec: Math.round(perFrame * (times.length - i - 1)),
          skipped: skippedCount,
        });
        prepared = nextPromise ? await nextPromise : null;
        // Yield so progress + Stop stay responsive.
        await new Promise((r) => setTimeout(r, 0));
      }
      if (paceRef.current != null) setLastPace(Math.round(paceRef.current * 10) / 10);
      if (!stopRef.current && inputs.length >= 2) {
        inputsRef.current = inputs;
        const out = runBrowserPipeline(inputs, personModelRef.current ? embeddings : null, vw, vh, {
          rackFull: full, holdSeconds: hold, graceSeconds: grace,
          carryWindowSeconds: carryWindow, carryHoldSeconds: carryHold,
          sampleFps, ptsPlus: settings?.ptsPlus ?? 1, ptsMinus: settings?.ptsMinus ?? -1,
        }, readyZones(calibRef.current));
        completed = true;
        setOutput(out);
        setSelFrame(0);
        const first = out.frames[0];
        if (first) {
          await seekVideo(v, first.t);
          setLiveFrame(first);
          drawOverlay(first, vw, vh, buildIdMap(out));
        }
        setRunNote(`Local run finished: ${inputs.length} frames sampled at ${sampleFps} fps over ${fmtClock(start)}–${fmtClock(end)}. Every number below was computed on this device from your video — nothing canned.${skippedCount > 0 ? ` ${skippedCount} of those frames matched the previous analysed frame (under the skip threshold), so the model was not re-run on them — they carry the previous frame's detections, which is the picture the model would have seen. Turn off "Skip unchanged frames" in step 3 for a full-cost run.` : ""}${out.scoredPlus + out.scoredMinus === 0 ? " Nothing scored — the Detection Funnel card beside the event list shows, with this run's own numbers, which stage stopped the events: slot occupancy, the per-slot hold, or carrying confirmation." : ""}`);
        toast("Analysis complete. Lab output is pending frame verification.");
        if (out.events.some(canSaveEvent)) pushLive.mutate(out);
        saveLive.mutate({
          sourceName: `Live Lab · ${videoName} · ${fmtClock(start)}–${fmtClock(end)}`,
          videoName,
          rackFull: full, holdSeconds: hold, graceSeconds: grace,
          sampleCount: inputs.length,
          durationSec: Math.round((end - start) * 10) / 10,
          rawTransitions: out.rawTransitions, heldTransitions: out.heldTransitions,
          scoredPlus: out.scoredPlus, scoredMinus: out.scoredMinus,
          inconclusive: out.inconclusiveCount + out.unconfirmedCount, pending: out.pendingCount,
          netPoints: out.netPoints,
          events: out.events.map((e) => ({ t: e.t, kind: e.kind, label: e.label, from: e.from, to: e.to, durationSec: e.durationSec, points: e.points, scored: e.scored, note: e.note })),
        });
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "Inference failed on this device.");
      setRunNote(e instanceof Error ? e.message : "Inference failed.");
    } finally {
      if (!completed) {
        setLiveFrame(null);
        drawOverlay(null, videoMeta.w, videoMeta.h);
      }
      setProcessing(false);
    }
  };

  const inspectFrame = (idx: number) => {
    if (!output || !videoMeta) return;
    const f = output.frames[idx];
    if (!f) return;
    setSelFrame(idx);
    setLiveFrame(f);
    const v = videoRef.current;
    if (v) void seekVideo(v, f.t).then(() => drawOverlay(f, videoMeta.w, videoMeta.h, idMap));
    else drawOverlay(f, videoMeta.w, videoMeta.h, idMap);
  };

  const seekToEvent = (e: LiveEvent) => {
    if (!output || !videoMeta) return;
    let best = 0;
    let bestD = Infinity;
    output.frames.forEach((f, i) => { const d = Math.abs(f.t - e.t); if (d < bestD) { bestD = d; best = i; } });
    inspectFrame(best);
  };

  const onCompareCsv = async (f: File | undefined) => {
    if (!f) return;
    const parsed = parseCompareCsv(await f.text(), sampleFps);
    if ("error" in parsed) { toast(parsed.error); return; }
    setCompare({ ...parsed, name: f.name });
    toast("Offline CSV loaded for comparison — it is your analyze_segment.py output, shown next to the live run, never as a live result.");
  };

  const downloadResults = () => {
    if (!output) return;
    const rows = [
      "time_sec,clock,event,slot,track,slots_from,slots_to,duration_sec,points,scored,verdict,note",
      ...output.events.map((e, i) => [e.t.toFixed(1), fmtClock(e.t), e.kind, e.slot ?? "", e.trackId ?? "", e.from, e.to, e.durationSec ?? "", e.points, e.scored, verdicts[i] ?? "accepted", `"${e.note.replace(/"/g, '""')}"`].join(",")),
      "",
      "frame_t,slots_occupied,rack_raw,rack_detected,rack_counted,rack_smooth,rack_held,persons,carrying,your_count",
      ...output.frames.map((f, i) => [f.t.toFixed(1), f.slotsOccupied, f.rackRaw, f.rackDetected, f.rackCounted, f.rackSmooth, f.rackHeld, f.persons.length, `"${f.carryingIds.join(";")}"`, humanCounts[i] ?? ""].join(",")),
    ];
    downloadFile("all-rack-live-lab-results.csv", rows.join("\n"));
    toast("Live Lab results (events + per-frame counts + your manual counts) downloaded.");
  };

  const downloadMarked = async () => {
    if (!output || !videoMeta || exporting || processing) return;
    const video = videoRef.current ?? captureVideoRef.current;
    const overlay = overlayRef.current;
    if (!video || !overlay) { toast("Load the tested video before downloading the marked copy."); return; }
    exportStopRef.current = false;
    setExporting(true);
    setExportLabel("Starting the marked recording…");
    try {
      const blob = await recordMarkedVideo(
        video,
        overlay,
        output.frames,
        output.events,
        videoMeta.w,
        videoMeta.h,
        (frame) => drawOverlay(frame, videoMeta.w, videoMeta.h, idMap, true),
        (t, end) => setExportLabel(`Recording marked video ${fmtClock(t)} / ${fmtClock(end)}`),
        () => exportStopRef.current,
      );
      const safe = (videoName || "test").replace(/\.[^.]+$/, "").replace(/[^\w.-]+/g, "-");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${safe}-marked.webm`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      downloadResults();
      toast(exportStopRef.current ? "Marked video stopped early and downloaded with the results." : "Marked video and results downloaded.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not download the marked video.");
    } finally {
      setExporting(false);
      setExportLabel("");
    }
  };

  const savableEvents = useMemo(() => {
    if (!output) return 0;
    return output.events.filter((event, index) => canSaveEvent(event) && (verdicts[index] ?? "accepted") !== "rejected").length;
  }, [output, verdicts]);

  // Detection funnel — shown when a run scores nothing, the exact
  // situation behind "the video has lots of events, why is it not
  // detecting them". An event must pass three stages (a slot's
  // occupancy changes → the change survives the per-slot hold →
  // carrying confirms it); these reasons name the stage that
  // stopped this run, in the run's own numbers, instead of leaving
  // a bare zero to guess from.
  const funnel = useMemo(() => {
    if (!output || output.scoredPlus + output.scoredMinus > 0) return null;
    const d = output.diagnostics;
    const takes = output.events.filter((e) => e.kind === "TAKE").length;
    const orphanReturns = output.events.filter((e) => e.kind === "INCONCLUSIVE").length;
    const reasons: string[] = [];
    reasons.push(
      `Occupancy stage: across ${d.samples} samples the 32 main-rack slots read ${d.minSlots}–${d.maxSlots} occupied (start ${d.startSlots} → end ${d.endSlots}), with ${output.rawTransitions} raw slot change(s). Events come from these slots, not the total count — the total (detected ${d.minDetected}–${d.maxDetected} inside the zones, counted ${d.minCounted}–${d.maxCounted}) staying pinned no longer hides a take, because one slot emptying is visible even when the model detects a different dumbbell elsewhere. A dumbbell whose centre sits inside a person's box is being held, not racked, and never fills a slot. On the timeline the bold line is the occupied-slot count; the amber lines are the total-count diagnostics.`,
    );
    if (output.heldTransitions === 0 && output.rawTransitions === 0) {
      reasons.push("Movement stage: no slot's raw occupancy ever changed — not one sample — so the hold filter had nothing to confirm. Only the main rack's 32 slots are watched: people training at the centre rack, benches or machines, or picking dumbbells up off the floor, are real gym activity the slots cannot see. If takes ARE visible on the main rack, check in the overlay that the video is really CAM 04's view — a dumbbell fills a slot only when its centre lands inside the main-rack polygon and projects into that slot's rail interval.");
    } else if (output.heldTransitions === 0) {
      reasons.push(`Movement stage: slot occupancy changed ${output.rawTransitions} time(s), but no slot stayed empty (or filled) for the full ${hold}s hold — every change was brief or flickered back, which people crossing in front of the rack cause at busy times (a slot reads empty while a body hides its dumbbell). Lower “Flicker hold time” in step 3 and re-run to test sensitivity.`);
    }
    if (output.unconfirmedCount > 0) {
      reasons.push(
        `Confirmation stage: ${output.unconfirmedCount} confirmed slot flip(s) were rejected as noise because no carrying ${d.carrierMode === "person" ? "START/STOP" : "start/stop"} fell within ±${carryWindow}s of the slot starting to change — the 27 Nov rule scores nothing without carrying evidence. This run saw ${d.carryStarts} carry start(s) and ${d.carryStops} stop(s) in total.` +
        (d.carryStarts + d.carryStops === 0
          ? d.carrierMode === "dumbbell"
            ? " None at all is the tell: person tracking is bundled and on by default, so if step 1 does not show the person detector Ready, this run fell back to rack-only mode — where the only evidence is an out-of-rack equipment track held for the carry-hold, and cam04cctv-v1 misses many dumbbells in hands (the Python pipeline uses dumbbell-v3 for carrying). Reload the person model in step 1 and re-run."
            : " None at all — no carrier was ever detected in this run."
          : ""),
      );
    }
    if (takes > 0) {
      reasons.push(`Scoring stage: ${takes} take(s) WERE confirmed by carrying — detection worked — but no return followed and the ${grace}s grace had not expired inside the video, so they sit as PENDING, not missed. A take near the end of a clip cannot resolve inside that clip.`);
    }
    if (orphanReturns > 0 && takes === 0) {
      reasons.push("Scoring stage: a slot refilled and was confirmed by carrying, but no open take exists for that slot (RETURN_NO_TAKE) — its take happened before this video started, or the slot was already empty at the first frame. Inconclusive by rule and never auto-scored. An operator can credit it manually from the Events page.");
    }
    return { d, reasons };
  }, [output, full, hold, grace, carryWindow]);

  const sel = processing ? liveFrame : output?.frames[selFrame] ?? liveFrame;
  const canRun = rackStatus === "ready" && !!videoMeta && !processing && !exporting && !pushLive.isPending && !(eventSaveRef.current && !pushedLive);

  const pointerNative = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget;
    if (!videoMeta || c.width === 0 || c.height === 0) return null;
    const r = c.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return null;
    const vx = ((e.clientX - r.left) / r.width) * c.width;
    const vy = ((e.clientY - r.top) / r.height) * c.height;
    return {
      vx,
      vy,
      native: [
        Math.round(Math.min(NATIVE_W, Math.max(0, vx * (NATIVE_W / videoMeta.w)))),
        Math.round(Math.min(NATIVE_H, Math.max(0, vy * (NATIVE_H / videoMeta.h)))),
      ] as Pt,
    };
  };

  const onCalibDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!editing || processing || !videoMeta) return;
    const pos = pointerNative(e);
    if (!pos) return;
    const pts = scalePoly(calib[activeZone], videoMeta.w, videoMeta.h);
    const hitR = Math.max(14, videoMeta.w / 90);
    const hit = pts.findIndex(([x, y]) => Math.hypot(x - pos.vx, y - pos.vy) <= hitR);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (hit >= 0) {
      dragRef.current = { zone: activeZone, index: hit };
      return;
    }
    dragRef.current = null;
    setCalib((c) => ({ ...c, [activeZone]: [...c[activeZone], pos.native] }));
  };

  const onCalibMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || !editing) return;
    const pos = pointerNative(e);
    if (!pos) return;
    setCalib((c) => ({
      ...c,
      [drag.zone]: c[drag.zone].map((p, i) => (i === drag.index ? pos.native : p)),
    }));
  };

  const saveCalibration = () => {
    const missing = (Object.keys(ZONE_LABEL) as ZoneId[]).filter((id) => calib[id].length < 3);
    if (missing.length) {
      toast(`${missing.map((id) => ZONE_LABEL[id]).join(", ")} needs at least 3 corners.`);
      return;
    }
    localStorage.setItem(CALIB_KEY, JSON.stringify(calib));
    downloadFile("calibration.json", JSON.stringify({ native: { w: NATIVE_W, h: NATIVE_H }, ...calib }, null, 2), "application/json");
    toast("Calibration saved in this browser. calibration.json was downloaded — the next run uses these zones.");
  };

  const onLoadCalibFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const v = JSON.parse(await file.text()) as Partial<LabZones>;
      if (!isPoly(v.rackMain) || !isPoly(v.rackCenter) || !isPoly(v.mirror)) {
        toast("That file needs rackMain, rackCenter, and mirror, each a list of [x, y] points.");
        return;
      }
      const next: LabZones = { rackMain: v.rackMain, rackCenter: v.rackCenter, mirror: v.mirror };
      setCalib(next);
      localStorage.setItem(CALIB_KEY, JSON.stringify(next));
      setEditing(true);
      setShowZones(true);
      toast("Calibration loaded. The next run uses these zones.");
    } catch {
      toast("Could not read that calibration file.");
    }
  };

  useEffect(() => {
    if (!videoMeta) return;
    drawOverlay(sel ?? null, videoMeta.w, videoMeta.h, idMap);
  }, [calib, editing, activeZone, videoMeta, sel, showZones, showBoxes]);

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Evaluation &amp; Testing — Live Model Lab</h1>
          <p className="sub">Upload a CAM 04 video and watch the actual model work: real detection, tracking, carrying confirmation and scoring, computed on your device — then check every event yourself, frame by frame</p>
        </div>
        <span className="chip blue">cam04cctv-v1 · ONNX Runtime · video never leaves this device</span>
      </div>

      <div className="card" style={{ padding: "13px 18px", marginBottom: 14, fontSize: 12.5, lineHeight: 1.65, color: "var(--ink2)" }}>
        <b>How to evaluate the whole system yourself:</b> ① the real weights load themselves — they ship with the console, nothing to find or pick → ② pick your video (the run covers all of it, start to finish) →
        ③ run live inference and watch the boxes, the slot strip and carry badges move → ④ step through every sampled frame,
        type the rack count <i>you</i> see next to the model&apos;s count → ⑤ accept or reject each event with your eyes on the
        evidence frame → ⑥ push only the accepted scored events into the console, confirm them on the Events page, and watch
        the Dashboard and LED board move. <b>Events are per-slot:</b> the main rack is divided into 32 calibrated slots
        along its rail — a slot that stays empty for the hold is a TAKE, a slot that refills is a RETURN, and every event
        carries its slot number. That is what makes a take register even though the total count stays pinned: when a
        dumbbell is picked up, the model often detects a different one in its place and the total never drops — the
        failure that produced 0 events from the total count. A dumbbell whose centre sits inside a person&apos;s box is
        being held, not racked, and never fills a slot. Carrying is a dumbbell in a person&apos;s box or a barbell
        overlapping them; dumbbells and barbells are one pool for carrying — type and weight don&apos;t matter. <b>Identities:</b> after each run, track fragments
        whose ReID galleries match at cosine ≥ 0.60 are merged into one person (P1, P2, …) — the post-hoc merge from
        reid_pipeline.py, the step that took 39 raw tracks to 15 identities in the Python test — so a person the tracker
        split across an occlusion reads as one identity in the events, the Tracks card and the overlay. <b>Scoring:</b> −1 to the taker when the grace
        expires; +1 to whoever re-racks it, whenever that happens — no time limit, so a late return still scores the
        re-racker. <b>Honest label:</b> the browser tracker is a port of the Python BoT-SORT+ReID
        pipeline (IoU + optional ReID cosine), not the identical tracker, and carrying in the browser uses cam04cctv-v1
        equipment where Python uses dumbbell-v3 — so judge the events on the frames, not on the label. The old canned
        “Verified / Busy” segments are gone: if it is shown as a result here, the browser computed it from your video.
      </div>

      <div className="grid-2" style={{ marginBottom: 14 }}>
        <div style={{ display: "grid", gap: 14 }}>
          <div className="card">
            <div className="card-head"><div><h3>1 · Model Weights</h3><p className="sub">Rack, person and ReID models ship with the console — they load automatically and are cached in this browser; person tracking is on by default</p></div>
              <span className={`chip ${rackStatus === "ready" ? "green" : rackStatus === "error" ? "red" : "gray"}`}>{rackStatus === "ready" ? "Rack model ready" : rackStatus === "loading" ? "Loading…" : "Rack model not loaded"}</span>
            </div>
            <div style={{ padding: "0 18px 18px", display: "grid", gap: 11 }}>
              <p style={{ fontSize: 12.5, color: "var(--ink2)", lineHeight: 1.6 }}>{rackInfo}</p>
              {loadPct !== null && <div className="progress" role="progressbar" aria-label="Model download progress"><i style={{ width: `${loadPct}%`, animation: "none", transform: "none" }} /></div>}
              <div className="sample-btns">
                <button className="btn sm" disabled={rackStatus === "loading" || rackStatus === "ready"} onClick={() => void loadRackBundled(true)}>{rackStatus === "ready" ? "Bundled model loaded automatically" : rackStatus === "loading" ? "Loading bundled model…" : "Reload bundled model"}</button>
                <button className="btn ghost sm" disabled={rackStatus === "loading"} onClick={() => rackFileRef.current?.click()}>Try a different .onnx file (optional)</button>
                <input ref={rackFileRef} type="file" accept=".onnx" className="hidden" aria-label="Optionally pick a different ONNX weights file to try" onChange={(e) => void onRackFile(e.target.files?.[0])} />
              </div>
              <div style={{ borderTop: "1px solid var(--line)", paddingTop: 11, display: "grid", gap: 9 }}>
                <p style={{ fontSize: 12.5 }}><b>Person detector</b> <span className={`chip ${personStatus === "ready" ? "green" : personStatus === "loading" ? "blue" : "gray"}`} style={{ marginLeft: 6 }}>{personStatus === "ready" ? "Loaded" : personStatus === "loading" ? "Loading…" : "Bundled"}</span></p>
                <p style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.55 }}>{personInfo}</p>
                <div className="sample-btns">
                  <button className="btn ghost sm" disabled={personStatus === "loading" || personStatus === "ready"} onClick={() => void loadPersonBundled(true)}>{personStatus === "ready" ? "Bundled person model loaded automatically" : personStatus === "loading" ? "Loading bundled person model…" : "Reload bundled person model"}</button>
                  <button className="btn ghost sm" disabled={personStatus === "loading"} onClick={() => personFileRef.current?.click()}>Try a different person .onnx (optional)</button>
                  <input ref={personFileRef} type="file" accept=".onnx" className="hidden" aria-label="Optionally pick a different COCO YOLO ONNX file for person detection" onChange={(e) => void onPersonFile(e.target.files?.[0])} />
                </div>
                <p style={{ fontSize: 12.5 }}><b>ReID embeddings</b> <span className={`chip ${reidStatus === "ready" ? "green" : reidStatus === "loading" ? "blue" : "gray"}`} style={{ marginLeft: 6 }}>{reidStatus === "ready" ? "Loaded" : reidStatus === "loading" ? "Loading…" : "Bundled"}</span></p>
                <p style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.55 }}>{reidInfo}</p>
                <div className="sample-btns">
                  <button className="btn ghost sm" disabled={reidStatus === "loading" || reidStatus === "ready"} onClick={() => void loadReidBundled(true)}>{reidStatus === "ready" ? "Bundled ReID loaded automatically" : reidStatus === "loading" ? "Loading bundled ReID…" : "Reload bundled ReID"}</button>
                  <button className="btn ghost sm" disabled={reidStatus === "loading"} onClick={() => reidFileRef.current?.click()}>Try a different ReID file (optional)</button>
                  <input ref={reidFileRef} type="file" accept=".onnx" className="hidden" aria-label="Optionally pick a different ReID ONNX weights file to try" onChange={(e) => void onReidFile(e.target.files?.[0])} />
                </div>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><div><h3>3 · Pipeline Parameters</h3><p className="sub">Same numbers as analyze_slots.py (per-slot) — change them and re-run to test sensitivity</p></div></div>
            <div style={{ padding: "0 18px 16px" }}>
              <div className="set-row"><div><b>Rack capacity (full)</b><span>Diagnostics only now — the total-count series on the timeline is clamped at this; events come from the 32 per-slot states, so a pinned total no longer hides takes · the counted total still excludes held-in-hand items and double boxes · the funnel reports the total&apos;s numbers after a run for comparison</span></div>
                <span className="num-input"><input type="number" aria-label="Rack capacity for this run" {...FIELDS.runEvaluation.rackFull} value={full} onChange={(e) => setFull(Number(e.target.value))} /><em>units</em></span></div>
              <div className="set-row"><div><b>Flicker hold time</b><span>A slot must stay empty (TAKE) or filled (RETURN) this long before the flip counts · forgiving reset after 2 samples back</span></div>
                <span className="num-input"><input type="number" aria-label="Flicker hold time for this run" {...FIELDS.runEvaluation.holdSeconds} value={hold} onChange={(e) => setHold(Number(e.target.value))} /><em>sec</em></span></div>
              <div className="set-row"><div><b>Re-rack grace period</b><span>When this expires the TAKER scores −1 · whoever re-racks scores +1 whenever it happens — returns have no time limit</span></div>
                <span className="num-input"><input type="number" aria-label="Grace period for this run" {...FIELDS.runEvaluation.graceSeconds} value={grace} onChange={(e) => setGrace(Number(e.target.value))} /><em>sec</em></span></div>
              <div className="set-row"><div><b>Carrying window</b><span>Carry START/STOP must fall within this of the slot starting to empty / refill</span></div>
                <span className="num-input"><input type="number" aria-label="Carrying confirmation window in seconds" min={1} max={30} value={carryWindow} onChange={(e) => setCarryWindow(Number(e.target.value))} /><em>sec</em></span></div>
              <div className="set-row"><div><b>Carry-hold</b><span>New carrying state must hold this long · 1-sample gaps forgiven</span></div>
                <span className="num-input"><input type="number" aria-label="Carry hold time in seconds" min={1} max={10} step={0.5} value={carryHold} onChange={(e) => setCarryHold(Number(e.target.value))} /><em>sec</em></span></div>
              <div className="set-row"><div><b>Sample rate</b><span>Frames analysed per second of video (Python ≈ 2.38) · the hold and carry-hold rules are time-based, so 1 fps keeps the same scoring windows at half the frames — raise it for a closer match to the Python runs, at roughly double the time</span></div>
                <span className="num-input"><input type="number" aria-label="Sampling rate in frames per second" min={0.5} max={5} step={0.5} value={sampleFps} onChange={(e) => setSampleFps(Number(e.target.value))} /><em>fps</em></span></div>
              <div className="set-row"><div><b>Skip unchanged frames</b><span>A frame whose picture matches the previous analysed frame (under 1% of pixels moved) reuses its detections instead of re-running the model — a still rack costs milliseconds per frame. Any real change runs the model, and a real run is forced at least every 8 skips. The reuse covers person tracks too — the signature spans the whole frame, so a person stepping in or moving always runs both models for real</span></div>
                <label style={{ display: "inline-flex", gap: 6, alignItems: "center", flex: "none", fontSize: 12.5, fontWeight: 600 }}>
                  <input type="checkbox" aria-label="Skip unchanged frames during a run" checked={skipUnchanged} onChange={(e) => setSkipUnchanged(e.target.checked)} /> Fast scan
                </label></div>
              <div className="set-row"><div><b>Rack confidence</b><span>cam04cctv-v1 equipment threshold — dumbbells and barbells (Python rack: 0.25)</span></div>
                <span className="num-input"><input type="number" aria-label="Rack detection confidence threshold" min={0.05} max={0.9} step={0.05} value={rackConf} onChange={(e) => setRackConf(Number(e.target.value))} /></span></div>
              <div className="set-row"><div><b>Person confidence</b><span>Person detector threshold (Python: 0.4, mirror fix)</span></div>
                <span className="num-input"><input type="number" aria-label="Person detection confidence threshold" min={0.05} max={0.9} step={0.05} value={personConf} onChange={(e) => setPersonConf(Number(e.target.value))} /></span></div>
              <div className="set-row"><div><b>Run coverage</b><span>Every run analyses the whole video, from 0:00 to the end — there is no window or length setting anymore. For a long CCTV file, expect the run to take the time the estimate under the run button shows; press Stop if you only need a look at part of it (a stopped run scores nothing).</span></div>
                <span className="chip gray" style={{ flex: "none" }}>Whole video</span></div>
              <p style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.6, marginTop: 10 }}>
                WASM inference takes roughly 1–4 s per sampled frame on a typical laptop — that is the fp32
                model running on CPU, and no page setting makes the model itself faster. What the page can
                do is not waste those seconds: the default 1 fps halves the frames versus 2 fps (the scoring
                windows are time-based, so they stay the same), a frame whose picture has not changed since
                the previous analysed frame skips the model entirely, and while a run is going the next frame
                is already being seeked and prepared during the current frame&apos;s inference — so the pace
                the progress line shows is close to the model&apos;s raw speed on your machine, and it shows
                the time left. Where this browser allows it, the work runs in a background worker so the
                console stays responsive — step 1 says which mode is active on this machine. A run
                always covers the whole video, so a long file takes a long run — the estimate under
                the run button says how long before you start.
              </p>
            </div>
          </div>
        </div>

        <div style={{ display: "grid", gap: 14 }}>
          <div className="card">
            <div className="card-head"><div><h3>2 · Test Video — Live View</h3><p className="sub">Plays and is analysed locally — the file is never uploaded to a server</p></div></div>
            <div style={{ padding: "0 18px 18px" }}>
              <label className="drop">
                <input type="file" accept="video/*" className="hidden" aria-label="Upload a CAM 04 test video"
                  onChange={(e) => onVideo(e.target.files?.[0])} />
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 20h16" /></svg>
                <b>Drop a video here, or tap to browse</b>
                <span>MP4 / MOV / MKV from CAM 04 · analysed frame-by-frame on this device</span>
              </label>
              {videoUrl && (
                <div style={{ marginTop: 12 }}>
                  <div className="live-stage">
                    <video ref={videoRef} src={videoUrl} controls={!processing && !exporting} preload="metadata" playsInline
                      style={{ visibility: processing ? "hidden" : "visible" }}
                      onLoadedMetadata={(e) => {
                        const v = e.currentTarget;
                        setVideoMeta({ dur: v.duration || 0, w: v.videoWidth || 1280, h: v.videoHeight || 720 });
                      }}
                      onSeeked={() => { if (!processing && sel) drawOverlay(sel, videoMeta?.w ?? 1280, videoMeta?.h ?? 720, idMap); }} />
                    <canvas ref={livePreviewRef} aria-label="Latest analyzed video frame"
                      style={{ display: processing ? "block" : "none", position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }} />
                    {/* Keep the capture decoder rendered so browsers continue
                        decoding. The live canvas shows its analyzed pixels. */}
                    <video ref={captureVideoRef} src={videoUrl} muted playsInline preload="auto" aria-hidden="true" tabIndex={-1}
                      style={{ position: "absolute", left: 0, top: 0, width: 1, height: 1, opacity: 0, pointerEvents: "none" }} />
                    <canvas ref={overlayRef}
                      className={`live-overlay${editing && !processing ? " editing" : ""}`}
                      aria-label={editing ? "Calibration overlay. Click to add a corner of the selected zone. Drag a corner to move it." : "Detection overlay: rack zones, mirror exclusion zone, dumbbell boxes and person tracks"}
                      onPointerDown={onCalibDown}
                      onPointerMove={onCalibMove}
                      onPointerUp={() => { dragRef.current = null; }}
                      onPointerCancel={() => { dragRef.current = null; }} />
                  </div>
                  <p style={{ fontSize: 12, color: "var(--muted)", fontWeight: 600, marginTop: 8 }}>
                    {videoName}{videoMeta ? ` · ${fmtClock(videoMeta.dur)} long · ${videoMeta.w}×${videoMeta.h}` : ""}
                    {sel ? ` · showing ${fmtClock(sel.t)} — slots ${sel.slotsOccupied}/32 occupied · rack raw ${sel.rackRaw} · held ${sel.rackHeld} · ${sel.persons.length} person track(s) · carrying: ${sel.carryingIds.length ? sel.carryingIds.map((id) => (output?.trackIdentity[id] ? `${output.trackIdentity[id]} (T${id})` : `Track ${id}`)).join(", ") : "none"}` : ""}
                  </p>
                  <SlotStrip frame={sel} />
                  <div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 12.5, marginTop: 6 }}>
                    <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={showBoxes} onChange={(e) => { setShowBoxes(e.target.checked); if (sel && videoMeta) setTimeout(() => drawOverlay(sel, videoMeta.w, videoMeta.h, idMap), 0); }} /> Detection boxes</label>
                    <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={showZones} onChange={(e) => { setShowZones(e.target.checked); if (sel && videoMeta) setTimeout(() => drawOverlay(sel, videoMeta.w, videoMeta.h, idMap), 0); }} /> Rack + mirror zones</label>
                  </div>
                  <div style={{ marginTop: 12, display: "grid", gap: 8 }}>
                    <div className="sample-btns">
                      <button type="button" className={`btn sm ${editing ? "" : "ghost"}`} disabled={!videoMeta || processing} onClick={() => { setEditing((v) => !v); setShowZones(true); }}>
                        {editing ? "Done editing zones" : "Edit rack and mirror"}
                      </button>
                      <button type="button" className="btn ghost sm" onClick={() => calibFileRef.current?.click()}>Load calibration.json</button>
                      <input ref={calibFileRef} type="file" accept="application/json,.json" className="hidden" aria-label="Load a calibration.json file" onChange={(e) => { void onLoadCalibFile(e.target.files?.[0]); e.currentTarget.value = ""; }} />
                    </div>
                    {editing && (
                      <>
                        <p style={{ fontSize: 12.5, color: "var(--ink2)", lineHeight: 1.55 }}>
                          Select a zone, then click the frame to add corners. Drag a corner to move it. The main rack should stop at the rack — the built-in polygon runs to the bottom of the frame, which includes the floor. A zone needs at least 3 corners. Save keeps it in this browser and downloads <b>calibration.json</b>. The next run scores with these zones.
                        </p>
                        <div className="sample-btns">
                          {(["rackMain", "rackCenter", "mirror"] as ZoneId[]).map((id) => (
                            <button type="button" key={id} className={`btn sm ${activeZone === id ? "" : "ghost"}`} onClick={() => setActiveZone(id)}>
                              {ZONE_LABEL[id]} ({calib[id].length})
                            </button>
                          ))}
                          <button type="button" className="btn ghost sm" onClick={() => setCalib((c) => ({ ...c, [activeZone]: c[activeZone].slice(0, -1) }))}>Undo point</button>
                          <button type="button" className="btn ghost sm" onClick={() => setCalib((c) => ({ ...c, [activeZone]: [] }))}>Clear {ZONE_LABEL[activeZone]}</button>
                          <button type="button" className="btn ghost sm" onClick={() => setCalib(defaultCalibration())}>Reset to built-in</button>
                          <button type="button" className="btn sm" onClick={saveCalibration}>Save calibration</button>
                        </div>
                      </>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: 9, marginTop: 12, flexWrap: "wrap" }}>
                    <button className="btn" disabled={!canRun} onClick={() => void runInference()}>
                      <svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5-13-7.5z" /></svg>
                      {processing ? "Running…" : "Run Live Inference"}
                    </button>
                    {processing && <button className="btn red" onClick={() => { stopRef.current = true; }}>Stop run</button>}
                  </div>
                  {!videoMeta && <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>Reading video metadata…</p>}
                  {videoMeta && rackStatus !== "ready" && <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>The rack model is loading automatically (step 1) — the run button enables as soon as it is ready.</p>}
                  {videoMeta && rackStatus === "ready" && !processing && (() => {
                    const frames = Math.max(0, Math.round(videoMeta.dur * Math.max(0.5, sampleFps)));
                    return (
                      <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>
                        A run covers the whole video — about {frames} frames at {sampleFps} fps
                        {lastPace != null
                          ? <> · at the ~{lastPace}s per frame measured on this machine, expect roughly {fmtClock(Math.round(frames * lastPace))} of processing{skipUnchanged ? " — less wherever frames are unchanged and get skipped" : ""}.</>
                          : <> · the pace is measured on this machine as the run goes, and the estimate appears here after the first run.</>}
                      </p>
                    );
                  })()}
                  {processing && progress && (
                    <div style={{ marginTop: 12 }}>
                      <div className="progress" role="progressbar" aria-label="Inference progress"><i style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%`, animation: "none", transform: "none" }} /></div>
                      <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 6 }}>
                        Frame {progress.done} / {progress.total} · video time {fmtClock(progress.t)}
                        {progress.perFrameSec != null ? ` · ~${progress.perFrameSec}s per frame on this machine` : ""}
                        {progress.skipped > 0 ? ` · ${progress.skipped} unchanged frame(s) skipped the model` : ""}
                        {progress.etaSec != null && progress.etaSec > 0 ? ` · about ${fmtClock(progress.etaSec)} left` : ""}
                        {runModeRef.current === "native"
                          ? " · native CPU inference on this device — watch the overlay."
                          : runModeRef.current === "mixed"
                            ? " · native CPU inference with browser fallback — watch the overlay."
                            : runModeRef.current === "worker"
                          ? " · inference runs in a background worker, so the console stays responsive — watch the overlay."
                          : runModeRef.current === "main-thread"
                            ? " · inference is running on the main thread in this browser, so the page may pause between frames — the run is still progressing; watch the overlay."
                            : " · detections are being computed now — watch the overlay."}
                      </p>
                    </div>
                  )}
                  {runNote && <p style={{ fontSize: 12.5, color: "var(--ink2)", lineHeight: 1.6, marginTop: 10 }}>{runNote}</p>}
                </div>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-head"><div><h3>Run Log</h3><p className="sub">Browser pipeline output, step by step — the same story analyze_slots.py prints</p></div></div>
            <div style={{ padding: "0 18px 18px" }}>
              <div className="logbox" role="log" aria-label="Live lab run log">
                {output ? output.log.join("\n") : processing ? "Inference running — the full log (carry starts/stops, holds, confirmations, scoring) appears when the run finishes." : "No live run yet. Load the model, pick a video, and press “Run Live Inference” — the whole video is analysed. Nothing here is pre-filled."}
              </div>
              <div style={{ marginTop: 12, display: "grid", gap: 8 }}>
                <label className="drop" style={{ padding: "13px 12px" }}>
                  <input ref={csvRef} type="file" accept=".csv,.txt" className="hidden" aria-label="Import an analyze_segment per-frame CSV for comparison"
                    onChange={(e) => void onCompareCsv(e.target.files?.[0])} />
                  <b style={{ fontSize: 13 }}>Compare with an offline per_frame.csv</b>
                  <span>Optional check: your Python run&apos;s CSV, shown beside the live result — never presented as a live result itself.</span>
                </label>
                {compare && output && (
                  <p style={{ fontSize: 12.5, color: "var(--ink2)", lineHeight: 1.6 }}>
                    <b>{compare.name}</b> (Python): {compare.samples} samples · {compare.transitions} raw transitions · counts {compare.min}–{compare.max}.<br />
                    <b>This live run</b> (browser): {output.frames.length} samples · {output.rawTransitions} raw slot change(s) · {output.heldTransitions} confirmed slot flip(s). Differences are expected where the browser&apos;s imgsz / carrying model differ — use the frame inspector to judge which is right.
                  </p>
                )}
                {compare && !output && <p style={{ fontSize: 12.5, color: "var(--ink2)" }}><b>{compare.name}</b>: {compare.samples} samples · {compare.transitions} raw transitions · counts {compare.min}–{compare.max}. Run live inference to compare against it.</p>}
              </div>
            </div>
          </div>
        </div>
      </div>

      {output && (
        <div>
          <div className="kpis">
            <div className="card kpi"><div className="micro">Slot Transitions <span>CONFIRMED FLIPS</span></div><div className="num">{output.heldTransitions}</div><div className="foot"><b>{output.rawTransitions}</b> raw slot change(s) · per-slot hold {hold}s · slots {output.diagnostics.minSlots}–{output.diagnostics.maxSlots}/32 occupied</div></div>
            <div className="card kpi"><div className="micro">Scored Returns <span>+1</span></div><div className="num green">{output.scoredPlus}</div><div className="foot">To <b>whoever re-racks</b> · confirmed by carrying · <b>no time limit</b></div></div>
            <div className="card kpi"><div className="micro">Missed Re-racks <span>−1</span></div><div className="num red">{output.scoredMinus}</div><div className="foot">To the <b>taker</b> at {grace}s grace expiry · <b>{output.unconfirmedCount}</b> change(s) rejected as noise</div></div>
            <div className="card kpi"><div className="micro">Needs Your Eyes <span>REVIEW</span></div><div className="num">{output.unconfirmedCount + output.inconclusiveCount + output.pendingCount}</div><div className="foot">Unconfirmed / inconclusive / pending · net <b>{output.netPoints > 0 ? "+" : ""}{output.netPoints} pts</b></div></div>
          </div>

          <div className="grid-2">
            <div style={{ display: "grid", gap: 14 }}>
              <div className="card">
                <div className="card-head"><div><h3>Occupied Slots Over Time</h3><p className="sub">Bold = confirmed occupied slots (the event source) · the total-count series (detected dotted amber · counted solid amber · smoothed teal) are diagnostics — the total can sit pinned at FULL while a slot visibly empties. Tap the chart to inspect a frame</p></div></div>
                <div style={{ padding: "2px 18px 8px" }}>
                  <Timeline output={output} rackFull={full} onPick={inspectFrame} />
                </div>
                <div className="card-head" style={{ borderTop: "1px solid var(--line)" }}>
                  <div><h3>Frame Inspector — manual check</h3><p className="sub">Step through the sampled frames and compare your own count with the model&apos;s</p></div>
                </div>
                <div style={{ padding: "0 18px 16px", display: "grid", gap: 10 }}>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <button className="btn ghost sm" disabled={selFrame <= 0} onClick={() => inspectFrame(selFrame - 1)}>← Prev frame</button>
                    <span className="mono">Frame {selFrame + 1} / {output.frames.length} · {sel ? fmtClock(sel.t) : ""}</span>
                    <button className="btn ghost sm" disabled={selFrame >= output.frames.length - 1} onClick={() => inspectFrame(selFrame + 1)}>Next frame →</button>
                    <input type="range" aria-label="Scrub sampled frames" min={0} max={output.frames.length - 1} value={selFrame}
                      onChange={(e) => inspectFrame(Number(e.target.value))} style={{ flex: 1, minWidth: 120 }} />
                  </div>
                  {sel && (
                    <>
                      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 13 }}>
                        <span>Slots occupied: <b>{sel.slotsOccupied} / 32</b>{sel.slotPending.some(Boolean) ? ` · flip pending on slot ${sel.slotPending.findIndex(Boolean)}` : ""}</span>
                        <span>Model rack count: <b>{sel.rackRaw}</b> (smooth {sel.rackSmooth} · held {sel.rackHeld})</span>
                        <span>Detected before clamp: <b>{sel.rackDetected}</b>{sel.rackDetected > full ? " — above full: the clamp is hiding movement at this moment" : ""}</span>
                        <span>Counted for the level: <b>{sel.rackCounted}</b>{sel.rackCounted !== sel.rackDetected ? ` — ${sel.rackDetected - sel.rackCounted} not counted (held in a hand / double box)` : ""}</span>
                        <span>Equipment seen: <b>{sel.equipment.length}</b> ({sel.dumbbells.length} dumbbell · {sel.barbellDets.length} barbell)</span>
                        <span>Persons: <b>{sel.persons.length}</b></span>
                        <span>Carrying: <b>{sel.carryingIds.length ? sel.carryingIds.map((id) => (output?.trackIdentity[id] ? `${output.trackIdentity[id]} (Track ${id})` : `Track ${id}`)).join(", ") : "—"}</b></span>
                      </div>
                      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                        <label htmlFor="humanCount" style={{ fontSize: 13, fontWeight: 600 }}>Your count for this frame (by eye):</label>
                        <input id="humanCount" type="number" min={0} max={60} style={{ width: 76, border: "1px solid var(--line2)", borderRadius: 8, padding: "7px 9px", fontFamily: "var(--mono)" }}
                          value={humanCounts[selFrame] ?? ""} placeholder="—"
                          onChange={(e) => setHumanCounts((m) => ({ ...m, [selFrame]: e.target.value }))} />
                        {(humanCounts[selFrame] ?? "") !== "" && (
                          <span className={`chip ${Number(humanCounts[selFrame]) === sel.rackRaw ? "green" : "amber"}`}>
                            {Number(humanCounts[selFrame]) === sel.rackRaw ? "Matches the model" : `Differs by ${Math.abs(Number(humanCounts[selFrame]) - sel.rackRaw)} — check the overlay boxes`}
                          </span>
                        )}
                      </div>
                      <div style={{ maxHeight: 170, overflowY: "auto", border: "1px solid var(--line)", borderRadius: 10 }}>
                        {output.frames.map((f, i) => (
                          <button key={i} className={`lrow ${i === selFrame ? "sel" : ""}`} style={{ gridTemplateColumns: "64px .7fr .7fr .7fr 1fr" }}
                            onClick={() => inspectFrame(i)} aria-label={`Inspect frame at ${fmtClock(f.t)}`}>
                            <span className="mono">{fmtClock(f.t)}</span>
                            <span>raw <b>{f.rackRaw}</b>{f.rackDetected !== f.rackRaw ? <span style={{ color: "var(--amber-dark)", fontWeight: 700 }}> det {f.rackDetected}</span> : null}{f.rackCounted !== f.rackDetected ? <span style={{ color: "var(--amber-dark)", fontWeight: 700 }}> cnt {f.rackCounted}</span> : null}</span>
                            <span>held <b>{f.rackHeld}</b> · slots <b>{f.slotsOccupied}</b></span>
                            <span>{f.persons.length} pers.</span>
                            <span style={{ color: "var(--muted)", fontSize: 12 }}>{f.carryingIds.length ? `carrying: ${f.carryingIds.map((id) => (output.trackIdentity[id] ? `${output.trackIdentity[id]}·T${id}` : `T${id}`)).join(", ")}` : "no carrying"}{(humanCounts[i] ?? "") !== "" ? ` · you: ${humanCounts[i]}` : ""}</span>
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </div>

              <div className="card">
                <div className="card-head"><div><h3>Tracks</h3><p className="sub">{output.frames[0]?.carrierMode === "person" ? "Person tracks from the browser tracker (IoU + ReID), merged after the run into identities: fragments of one person are joined when their ReID galleries match at cosine ≥ 0.60 — the reid_pipeline.py rule — so one person keeps one P-number even when the tracker split them across occlusions" : "This run had no person detections — carrying evidence came from out-of-rack equipment tracks (dumbbell or barbell). Person tracking is bundled and on by default; if the person detector is not Ready in step 1, reload it there and re-run"}</p></div></div>
                <div>
                  {output.identities.map((idn) => (
                    <div className="lrow" key={idn.identity} style={{ gridTemplateColumns: "auto 1fr auto" }}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                        <i style={{ width: 12, height: 12, borderRadius: 4, background: trackColor(idn.trackIds[0] ?? 1), display: "inline-block" }} />
                        <b>{idn.identity}</b>
                      </span>
                      <span style={{ color: "var(--muted)", fontSize: 12.5 }}>
                        {idn.trackIds.length > 1 ? `merged from Track ${idn.trackIds.join(" + Track ")}` : `Track ${idn.trackIds[0] ?? "—"}`} · {idn.frames} frames · {fmtClock(idn.firstT)}–{fmtClock(idn.lastT)} · carrying in {idn.carryingFrames} frames{idn.bestCosine !== null ? ` · merge cosine ${idn.bestCosine.toFixed(2)}` : ""}
                      </span>
                      <span className={`pts ${idn.score > 0 ? "pos" : idn.score < 0 ? "neg" : ""}`}>{idn.score > 0 ? "+" : ""}{idn.score} pts</span>
                    </div>
                  ))}
                  {output.tracks.filter((tr) => !output.trackIdentity[tr.trackId]).map((tr) => (
                    <div className="lrow" key={tr.trackId} style={{ gridTemplateColumns: "auto 1fr auto" }}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                        <i style={{ width: 12, height: 12, borderRadius: 4, background: trackColor(tr.trackId), display: "inline-block" }} />
                        <b>Track {tr.trackId}</b>
                      </span>
                      <span style={{ color: "var(--muted)", fontSize: 12.5 }}>{tr.frames} frames · {fmtClock(tr.firstT)}–{fmtClock(tr.lastT)} · carrying in {tr.carryingFrames} frames{output.identities.length > 0 ? " · no identity — too short, or no ReID match strong enough to merge" : ""}</span>
                      <span className={`pts ${tr.score > 0 ? "pos" : tr.score < 0 ? "neg" : ""}`}>{tr.score > 0 ? "+" : ""}{tr.score} pts</span>
                    </div>
                  ))}
                  {output.tracks.length === 0 && <p className="sub" style={{ padding: "0 18px 16px" }}>No person tracks in this video (rack-only mode or an empty floor). Events above still show the equipment-track carrying evidence in their notes.</p>}
                </div>
              </div>
            </div>

            <div style={{ display: "grid", gap: 14 }}>
              {funnel && (
                <div className="card">
                  <div className="card-head"><div><h3>Detection Funnel — why nothing scored</h3><p className="sub">An event must pass three stages: a slot&apos;s occupancy changes, the change survives the hold, carrying confirms it. This is where this run stopped — in its own numbers</p></div></div>
                  <div style={{ padding: "0 18px 16px", display: "grid", gap: 9 }}>
                    <p className="mono" style={{ fontSize: 12, lineHeight: 1.7 }}>
                      {funnel.d.samples} samples · slots {funnel.d.minSlots}–{funnel.d.maxSlots}/32 occupied (start {funnel.d.startSlots} → end {funnel.d.endSlots}) · {output.rawTransitions} raw slot change(s) → {output.heldTransitions} confirmed flip(s) · {funnel.d.carryStarts} carry start(s) / {funnel.d.carryStops} stop(s) · {output.events.length} event(s) · total count (diagnostics): detected {funnel.d.minDetected}–{funnel.d.maxDetected}, counted {funnel.d.minCounted}–{funnel.d.maxCounted}
                    </p>
                    {funnel.reasons.map((r, i) => (
                      <p key={i} style={{ fontSize: 12.5, color: "var(--ink2)", lineHeight: 1.65 }}>{r}</p>
                    ))}
                  </div>
                </div>
              )}

              <div className="card">
                <div className="card-head"><div><h3>Events awaiting review</h3><p className="sub">Tap an event to inspect its frame. Review the saved video in the Event Log before confirming any points.</p></div></div>
                <div>
                  {output.events.map((e, i) => (
                    <div key={i} style={{ borderTop: "1px solid var(--line)", padding: "11px 18px", display: "grid", gap: 7 }}>
                      <div style={{ display: "flex", gap: 9, alignItems: "center", flexWrap: "wrap" }}>
                        <button className="mono" style={{ background: "none", border: "none", color: "var(--blue)", fontWeight: 700, padding: 0 }} onClick={() => seekToEvent(e)} aria-label={`Jump video to event at ${fmtClock(e.t)}`}>{fmtClock(e.t)}</button>
                        {eventChip(e)}
                        <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{e.slot !== null ? `slot ${e.slot} · ` : ""}slots occupied {e.from} → {e.to}{e.trackId !== null ? ` · ${e.identity ? `${e.identity} (Track ${e.trackId})` : `Track ${e.trackId}`}` : ""}{e.durationSec !== null ? ` · ${e.durationSec}s out` : ""}</span>
                        <span className={`pts ${e.points > 0 ? "pos" : e.points < 0 ? "neg" : ""}`} style={{ marginLeft: "auto" }}>{e.scored ? `${e.points > 0 ? "+" : ""}${e.points}` : "—"}</span>
                      </div>
                      <p style={{ fontSize: 12.5, color: "var(--muted)", lineHeight: 1.6 }}>{e.note}</p>
                      {e.scored && !eventSaveRef.current && (
                        <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }} role="group" aria-label={`Your verdict on event at ${fmtClock(e.t)}`}>
                          {(["accepted", "check", "rejected"] as Verdict[]).map((vd) => (
                            <button key={vd} className={`btn sm ${(verdicts[i] ?? "accepted") === vd ? "" : "ghost"}`}
                              disabled={pushLive.isPending || !!eventSaveRef.current}
                              onClick={() => setVerdicts((m) => ({ ...m, [i]: vd }))}>
                              {vd === "accepted" ? "✓ Looks correct" : vd === "check" ? "Needs re-check" : "✗ False — reject"}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                  {output.events.length === 0 && <p className="sub" style={{ padding: "14px 18px" }}>No events in this video. The Detection Funnel card above shows exactly which stage stopped them — slot occupancy, hold, or carrying — with this run&apos;s numbers, and the Run Log tells the same story.</p>}
                </div>
              </div>

              <div className="card">
                <div className="card-head"><div><h3>Save events and videos</h3><p className="sub">Review the saved evidence in the Event Log</p></div></div>
                <div style={{ padding: "0 18px 18px", display: "grid", gap: 9 }}>
                  <p style={{ fontSize: 12.5, color: "var(--muted)", lineHeight: 1.6 }}>
                    {savedRunId ? `This run is saved as evaluation run #${savedRunId} (see Previous Runs). ` : "Saving this run to the console… "}
                    TAKE, RETURN and MISSING events are saved automatically with video clips around the event.
                    Keep this tab open until saving finishes. Lab output is pending frame verification.
                    A proposed +1 becomes final only after an operator confirms the return.
                    Download marked video plays the test once with zones, boxes, tracks and event labels burned in, and also downloads the results CSV. Keep this tab open until the recording finishes.
                  </p>
                  {eventSaveError && <p role="alert">{eventSaveError}</p>}
                  <button className="btn green" style={{ justifyContent: "center" }} disabled={savableEvents === 0 || pushLive.isPending || pushedLive}
                    onClick={() => pushLive.mutate(undefined)}>
                    {clipRecordLabel
                      ? clipRecordLabel
                      : pushedLive
                        ? "Events and videos saved — open Event Log"
                        : eventSaveError ? "Retry saving event videos" : `Save ${savableEvents} event(s) with video`}
                  </button>
                  <button className="btn" style={{ justifyContent: "center" }} disabled={exporting || processing} onClick={() => void downloadMarked()}>
                    {exporting ? exportLabel || "Recording marked video…" : "Download marked video + results"}
                  </button>
                  {exporting && <button className="btn red" style={{ justifyContent: "center" }} onClick={() => { exportStopRef.current = true; }}>Stop and download what was recorded</button>}
                  <button className="btn ghost" style={{ justifyContent: "center" }} disabled={exporting} onClick={downloadResults}>Download Results + Frame Counts CSV</button>
                </div>
              </div>

              <div className="card">
                <div className="card-head"><div><h3>Previous Runs</h3><p className="sub">Stored on the server — server-engine and Live Lab runs together</p></div></div>
                <div>
                  {state.evalRuns.map((r) => (
                    <div className="lrow" key={r.id} style={{ gridTemplateColumns: "1fr auto" }}>
                      <span style={{ minWidth: 0 }}>
                        <b style={{ display: "block", fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.sourceName}</b>
                        <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
                          {new Date(r.createdAt).toLocaleString()} · hold {r.holdSeconds}s · grace {r.graceSeconds}s{r.pushed ? " · pushed" : ""}
                        </span>
                      </span>
                      <span className={`pts ${r.netPoints >= 0 ? "pos" : "neg"}`}>{r.netPoints > 0 ? "+" : ""}{r.netPoints} pts</span>
                    </div>
                  ))}
                  {state.evalRuns.length === 0 && <p className="sub" style={{ padding: "0 18px 16px" }}>No runs yet.</p>}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
