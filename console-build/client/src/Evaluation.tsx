import { EquipmentVideo } from "./EquipmentVideo";
import { readReferences, referenceKey, slotPatch, type EmptyReferences } from "./live/slotVisibility";
import { scaleSlotBoxes, validSlotBoxes, type SlotBox } from "./live/physicalSlots";
import { canSaveEvent, hasEventEvidence, hasReviewClip, isReviewCue } from "./live/eventEvidence";
import { AnalysisInterruptedError, retryAnalysis, AnalysisConnectionError, activeAnalysis, analysisClip, analysisHealth, analysisResult, cancelMarkedVideo, cam04Calibration, isRememberedAnalysis, markedVideoDownload, markedVideoStatus, prepareMarkedVideo, rememberedAnalysis, releaseAnalysis, stopActiveAnalysis, type AnalysisConfig, type BackgroundSave, type UploadProgress } from "./live/backendAnalysis";
import { retryRackTaskSave, activeRackTask, clearFinishedRackTask, startRackTask, subscribeRackTask, type RackReport, type RackTask } from "./live/backgroundAnalysis";
import { inferencePercent, matchingAnalysedFrame } from "./live/footageSync";
import { carryingLabels, previewPersonColor, previewPersonLabel } from "./live/preview";
import { CAM04_OVERRIDE_KEY, cameraOverride, parseCameraProfile } from './live/cameraCalibration';
import { ExpiredAnalysisVideo, saveAnalysisClips } from "./live/media";
import { seekVideo } from "./live/videoPlayback";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { randomId } from "./randomId";
import { downloadFile, fmtClock, toast, type State } from "./shared";
import { MIRROR_POLY, NATIVE_H, NATIVE_W, RACK_CENTER, RACK_MAIN, pointInPolygon, scalePoly,
  type FrameResult, type LabZones, type MachineZone, type LiveEvent, type PipelineOutput } from "./live/pipeline";

type Verdict = "accepted" | "rejected" | "check";
type ModelStatus = "idle" | "loading" | "ready" | "error";
const ACTIVE_ANALYSIS_QUERY = ["video-analysis", "active"];
type EventSave = {
  request: Parameters<typeof api.pushLiveEvents>[0];
  payloadKey?: string;
  ids: string[] | null;
  uploaded: Set<string>;
  sources: string[];
};

function eventChip(e: LiveEvent) {
  if (isReviewCue(e)) return <span className="chip amber">Possible {e.suggestedKind} · review</span>;
  if (e.kind === "RETURN") return e.scored ? <span className="chip green">RETURN · re-racked</span> : <span className="chip amber">RETURN · review</span>;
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
          const unknown = !frame || frame.slotObservations?.[i] === "unknown";
          const bg = unknown ? "#64748b" : isPending ? "var(--amber)" : isOcc ? "var(--green)" : "var(--red)";
          return (
            <span
              key={i}
              title={`Slot ${i + 1} — ${unknown ? "visibility or baseline unknown" : isPending ? "flip pending (hold running)" : isOcc ? "occupied" : "empty"}`}
              style={{
                flex: 1, minWidth: 0, height: 24, borderRadius: 4, background: bg,
                color: isPending ? "#3d2c00" : "#fff", fontSize: 9.5, fontWeight: 700,
                display: "flex", alignItems: "center", justifyContent: "center",
                fontFamily: "var(--mono)", overflow: "hidden",
              }}
            >
              {i + 1}
            </span>
          );
        })}
      </div>
      <p style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 600, marginTop: 5 }}>
        {frame?.slotObservations
          ? `Slots ${occ}/32 confirmed occupied · ${frame.slotObservations.filter(state => state === "unknown").length} unknown in this frame · amber pending`
          : frame ? `Projection bins ${occ}/32 occupied · slot diagnostics` : "Slots update during analysis"}
      </p>
    </div>
  );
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
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Occupied-slots timeline from the browser run: bold line is the confirmed occupied-slot count">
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
type FixedZone = "rackMain" | "rackCenter" | "mirror";
type ZoneId = FixedZone | number;
function zonePoints(zones: LabZones, id: ZoneId) {
  return typeof id === "number" ? zones.machines?.[id]?.points ?? [] : zones[id];
}
function withPoints(zones: LabZones, id: ZoneId, points: Pt[]): LabZones {
  return typeof id === "number"
    ? { ...zones, machines: zones.machines?.map((zone, i) => i === id ? { ...zone, points } : zone) }
    : { ...zones, [id]: points };
}
function validMachines(value: unknown): value is MachineZone[] {
  return Array.isArray(value) && value.every(z => z && typeof z.name === "string" && z.name.trim() &&
    (z.type === "bench" || z.type === "machine") && isPoly(z.points) && z.points.length >= 3 &&
    z.points.every(([x,y]: Pt) => x >= 0 && x <= NATIVE_W && y >= 0 && y <= NATIVE_H));
}
const CALIB_KEY = "allrack-lab-calibration";
const slotStorageKey = (file: File) => `allrack-slot-boxes-v1:${JSON.stringify([file.name, file.size, file.lastModified])}`;
const slotColor = (frame: FrameResult | null, index: number) => !frame || frame.slotObservations?.[index] === "unknown" ? "#94a3b8"
  : frame.slotPending[index] ? "#f5a300" : frame.slotStates[index] ? "#34d399" : "#f87171";
const ZONE_LABEL: Record<FixedZone, string> = {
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
    return { rackMain: v.rackMain, rackCenter: v.rackCenter, mirror: v.mirror, machines: validMachines(v.machines) ? v.machines : [] };
  } catch {
    return defaultCalibration();
  }
}

function readyZones(zones: LabZones): LabZones {
  return {
    machines: zones.machines?.filter(z => z.points.length >= 3),
    rackMain: zones.rackMain.length >= 3 ? zones.rackMain : clonePoly(RACK_MAIN),
    rackCenter: zones.rackCenter.length >= 3 ? zones.rackCenter : clonePoly(RACK_CENTER),
    mirror: zones.mirror.length >= 3 ? zones.mirror : clonePoly(MIRROR_POLY),
  };
}

function RackTracks({ output }: { output: PipelineOutput }) {
  const eventTracks = new Set(output.events.filter((event) => canSaveEvent(event))
    .map((event) => event.trackId));
  const tracks = [
    ...output.identities.map((group) => ({ ...group, label: group.identity })),
    ...output.tracks.filter((track) => track.frames > 0 && !output.trackIdentity[track.trackId])
      .map((track) => ({ ...track, label: previewPersonLabel(track), trackIds: [track.trackId] })),
  ];
  const relevant = tracks.filter((track) => track.trackIds.some((id) => eventTracks.has(id)));
  const others = tracks.filter((track) => track.trackIds.every((id) => !eventTracks.has(id)));
  const row = (track: (typeof tracks)[number]) => (
    <div className="lrow" key={track.label} style={{ gridTemplateColumns: "auto 1fr auto" }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
        <i style={{ width: 12, height: 12, borderRadius: 4, background: previewPersonColor({ identity: track.identity, trackId: track.trackIds[0] }) }} />
        <b>{track.label}</b>
      </span>
      <span className="sub">
        {track.trackIds.length > 1 ? `Tracks ${track.trackIds.join(", ")} · ` : track.identity ? `Track ${track.trackIds[0]} · ` : ""}
        {fmtClock(track.firstT)}–{fmtClock(track.lastT)} · {track.frames} frames · {track.carryingFrames} carrying
      </span>
      <span className={`pts ${track.score > 0 ? "pos" : track.score < 0 ? "neg" : ""}`}>{track.score > 0 ? "+" : ""}{track.score} pts</span>
    </div>
  );
  return (
    <div className="card">
      <div className="card-head"><div><h3>Rack Event Tracks</h3><p className="sub">P numbers identify people within this session. T numbers identify temporary tracks. Pending means the match is uncertain. Confirm membership in the Event Log.</p></div></div>
      {relevant.length ? relevant.map(row) : <p className="sub" style={{ padding: "0 18px 12px" }}>No rack event could be linked to a person track.</p>}
      {others.length > 0 && (
        <details style={{ padding: "0 18px 12px" }}>
          <summary style={{ cursor: "pointer" }}>Other tracks and appearance groups ({others.length})</summary>
          {others.map(row)}
        </details>
      )}
    </div>
  );
}

export function Evaluation({ state }: { state: State }) {
  const queryClient = useQueryClient();
  const [rackStatus, setRackStatus] = useState<ModelStatus>("idle");
  const [rackInfo, setRackInfo] = useState("Checking the Python analysis service…");
  const analysisIdRef = useRef<string | null>(null);
  const keepReviewClipsRef = useRef(false);
  const [backendJobActive, setBackendJobActive] = useState(false);
  const [recovery, setRecovery] = useState<{ id: string; config: AnalysisConfig; interrupted?: boolean } | null>(null);
  const serverJobQuery = useQuery({
    queryKey: ACTIVE_ANALYSIS_QUERY, queryFn: ({ signal }) => activeAnalysis(signal),
    refetchInterval: 4000, retry: false,
  });
  const serverJob = serverJobQuery.data;
  const stopServerJob = useMutation({
    mutationFn: stopActiveAnalysis,
    onSuccess: (stopped, id) => {
      if (stopped && analysisIdRef.current === id) {
        analysisIdRef.current = null;
        setBackendJobActive(false);
        setRecovery(null);
      }
      toast(stopped ? "Stop requested for the server job." : "That job has already finished.");
    },
    onError: error => toast(error instanceof Error ? error.message : "Could not stop the server job."),
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: ACTIVE_ANALYSIS_QUERY }); },
  });
  const dismissBackendJob = useCallback(async () => {
    keepReviewClipsRef.current = false;
    setRecovery(null);
    const id = analysisIdRef.current;
    if (!id) {
      setBackendJobActive(false);
      return;
    }
    analysisIdRef.current = null;
    setBackendJobActive(false);
    if (activeRackTask()?.id === id && activeRackTask()?.backgroundEvents) return;
    await releaseAnalysis(id);
    void queryClient.invalidateQueries({ queryKey: ACTIVE_ANALYSIS_QUERY });
  }, [queryClient]);
  const checkService = async () => {
    setRackStatus("loading");
    try {
      await analysisHealth(AbortSignal.timeout(15000));
      setRackStatus("ready");
      setRackInfo("CAM04 equipment, YOLO person detection and BoT-SORT with ReID are configured on this computer.");
    } catch (error) {
      setRackStatus("error");
      setRackInfo(error instanceof Error ? error.message : "Python analysis service unavailable.");
    }
  };
  useEffect(() => {
    void checkService();
  }, []);

  // --- video ---
  const sourceFileRef = useRef<File | null>(null);
  const runAbortRef = useRef<AbortController | null>(null);
  const runLockRef = useRef(false);
  const liveRunKeyRef = useRef<string | null>(null);
  const runSlotsRef = useRef<SlotBox[] | undefined>(undefined);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoName, setVideoName] = useState("");
  const [videoMeta, setVideoMeta] = useState<{ dur: number; w: number; h: number } | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const calibFileRef = useRef<HTMLInputElement>(null);
  const slotFileRef = useRef<HTMLInputElement>(null);
  const [slotBoxes, setSlotBoxes] = useState<SlotBox[]>([]);
  const [savedSlotBoxes, setSavedSlotBoxes] = useState<SlotBox[]>();
  const [emptyRefs, setEmptyRefs] = useState<EmptyReferences>({});
  const [machineName, setMachineName] = useState("");
  const [machineType, setMachineType] = useState<MachineZone["type"]>("bench");
  const [editingSlots, setEditingSlots] = useState(false);
  const [activeSlot, setActiveSlot] = useState(0);
  const [slotDraft, setSlotDraft] = useState<SlotBox | null>(null);
  const slotAnchor = useRef<Pt | null>(null);
  const [calib, setCalib] = useState<LabZones>(loadCalibration);
  const [profileState, setProfileState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [profileNote, setProfileNote] = useState('Loading saved CAM 04 zones…');
  const [profileAttempt, setProfileAttempt] = useState(0);
  const profileSignature = useRef<string | null>(null);
  const profileZones = useRef<LabZones | null>(null);
  const [editing, setEditing] = useState(false);
  const [activeZone, setActiveZone] = useState<ZoneId>("rackMain");
  const calibRef = useRef(calib);
  calibRef.current = calib;
  useEffect(() => {
    const controller = new AbortController();
    const initial = calibRef.current;
    setProfileState('loading');
    void cam04Calibration(AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]))
      .then(parseCameraProfile).then(profile => {
        if (controller.signal.aborted) return;
        profileSignature.current = profile.signature;
        profileZones.current = profile.zones;
        let saved: LabZones | null = null;
        try { saved = cameraOverride(localStorage.getItem(CAM04_OVERRIDE_KEY), profile.signature); } catch { /* server profile still works */ }
        if (calibRef.current === initial) setCalib(saved ?? profile.zones);
        setProfileState('ready');
        setProfileNote(calibRef.current !== initial ? 'CAM 04 profile loaded; your current zone edits are kept.'
          : saved ? 'CAM 04 zones · saved browser override.' : 'CAM 04 zones · saved camera profile. Physical slots are separate.');
      }).catch(error => {
        if (controller.signal.aborted) return;
        setProfileState('error');
        setProfileNote(`CAM 04 zones could not load: ${error instanceof Error ? error.message : String(error)} Retry after the Python service is available.`);
      });
    return () => controller.abort();
  }, [profileAttempt]);
  const dragRef = useRef<{ zone: ZoneId; index: number } | null>(null);
  // Live pixels come from the backend's exact analyzed frame.
  const full = state.settings?.rackFull ?? 32, hold = state.settings?.holdSeconds ?? 10;
  const carryWindow = 5, carryHold = 3, rackConf = state.settings?.confidence ?? .25, personConf = .4;
  const [grace, setGrace] = useState(state.settings?.graceSeconds ?? 300);
  useEffect(() => {
    // A newly loaded settings row must replace the initial page fallback.
    setGrace(state.settings?.graceSeconds ?? 300);
  }, [state.settings?.graceSeconds]);
  const [personDetail, setPersonDetail] = useState(false);
  const [sampleFps, setSampleFps] = useState(5);
  const [frameMode, setFrameMode] = useState<"sampled" | "adaptive" | "all" | 20 | 30>("sampled");
  const [skipUnchanged, setSkipUnchanged] = useState(false);

  // --- processing ---
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; frame: FrameResult; processedFps: number | null; etaSec: number | null; skipped: number; sourceFrames?: boolean; estimatedTotal?: boolean; framesComplete?: boolean } | null>(null);
  const stopRef = useRef(false);
  const [liveFrame, setLiveFrame] = useState<FrameResult | null>(null);
  const [output, setOutput] = useState<PipelineOutput | null>(null);
  const [detailStage, setDetailStage] = useState("");
  const detailDownload = useRef<AbortController | null>(null);
  const openReport = useMutation({
    mutationFn: async (id: string) => {
      const report = await analysisResult<RackReport>(id, AbortSignal.timeout(60_000), true);
      if (!report.diagnostics) throw new Error("The saved job is not a rack report.");
      return report;
    },
    onSuccess: (report, id) => {
      if (!isRememberedAnalysis(id)) return;
      analysisIdRef.current = id;
      setBackendJobActive(true);
      setServerOwnsPersistence(true);
      setSelFrame(0);
      setLiveFrame(null);
      setOutput(report);
    },
  });
  const frameDetails = useMutation({
    mutationFn: (id: string) => {
      const controller = new AbortController();
      detailDownload.current = controller;
      return analysisResult<RackReport>(id, controller.signal, false, setDetailStage);
    },
    onSuccess: (report, id) => {
      if (analysisIdRef.current === id) setOutput(current => current && { ...current, frames: report.frames });
    },
    onSettled: () => { detailDownload.current = null; setDetailStage(""); },
  });
  const [liveEvents, setLiveEvents] = useState<LiveEvent[]>([]);
  const [liveLog, setLiveLog] = useState<string[]>([]);
  const [runNote, setRunNote] = useState("");
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);

  // --- review ---
  const [selFrame, setSelFrame] = useState(0);
  const [verdicts, setVerdicts] = useState<Record<number, Verdict>>({});
  const [humanCounts, setHumanCounts] = useState<Record<number, string>>({});
  const [equipmentBusy, setEquipmentBusy] = useState(false);
  const [steadyBoxes, setSteadyBoxes] = useState(true);
  const [showBoxes, setShowBoxes] = useState(true);
  const [showZones, setShowZones] = useState(true);
  const [savedRunId, setSavedRunId] = useState<number | null>(null);
  const [pushedLive, setPushedLive] = useState(false);
  /** Blocks a new run while event videos are partially saved in the DB (not just in a ref). */
  const [eventSaveBlocking, setEventSaveBlocking] = useState(false);
  const [clipRecordLabel, setClipRecordLabel] = useState("");
  const [eventSaveError, setEventSaveError] = useState("");
  const [evidenceWarning, setEvidenceWarning] = useState("");
  const [reportSaveError, setReportSaveError] = useState("");
  const exportJob = output && backendJobActive ? analysisIdRef.current : null;
  const markedQuery = useQuery({
    queryKey: ["marked-video", exportJob],
    queryFn: ({ signal }) => markedVideoStatus(exportJob!, signal),
    enabled: !!exportJob && !processing,
    retry: false,
    refetchInterval: query => {
      const status = query.state.data?.status;
      return status === "queued" || status === "encoding" ? 2500 : false;
    },
  });
  const marked = markedQuery.data;
  const prepareMarked = useMutation({
    mutationFn: (id: string) => prepareMarkedVideo(id, { showBoxes, showZones, steadyBoxes }),
    onSuccess: (result, id) => queryClient.setQueryData(["marked-video", id], result),
  });
  const cancelMarked = useMutation({
    mutationFn: cancelMarkedVideo,
    onSuccess: (_, id) => queryClient.invalidateQueries({ queryKey: ["marked-video", id] }),
  });
  const exporting = prepareMarked.isPending || marked?.status === "queued" || marked?.status === "encoding";
  const eventSaveRef = useRef<EventSave | null>(null);
  const mountedRef = useRef(false);
  const legacyReportRef = useRef<((report: RackReport) => void) | null>(null);
  const [serverOwnsPersistence, setServerOwnsPersistence] = useState(false);
  const [backgroundSave, setBackgroundSave] = useState<BackgroundSave | undefined>();
  const taskUpdateRef = useRef<(task: RackTask) => void>(() => {});
  const taskReportRef = useRef<RackReport | undefined>(undefined);
  const currentTaskRef = useRef<RackTask | null>(null);
  const syncPlaybackRef = useRef<(mediaTime: number) => void>(() => {});
  const [playbackTask, setPlaybackTask] = useState<RackTask | null>(null);
  const [previewMode, setPreviewMode] = useState<"analysis" | "footage">("analysis");
  const [settledSeek, setSettledSeek] = useState<number | null>(null);
  const followingAnalysis = processing && previewMode === "analysis";
  const analysedThrough = progress?.frame.t;
  const [playing, setPlaying] = useState(false);
  const [playbackError, setPlaybackError] = useState("");
  const [compare, setCompare] = useState<CsvCompare | null>(null);
  const csvRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      currentTaskRef.current = null;
      detailDownload.current?.abort();
    };
  }, []);

  useEffect(() => () => {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
  }, [videoUrl]);

  taskUpdateRef.current = (task) => {
    if (currentTaskRef.current !== task) {
      currentTaskRef.current = task;
      if (task.running) {
        setFrameMode(task.config.adaptiveTracking ? "adaptive" : task.config.detectorFps ?? (task.config.allFrames ? "all" : "sampled"));
        setSampleFps(task.config.sampleFps);
      }
    }
    if (sourceFileRef.current !== task.file) {
      sourceFileRef.current = task.file;
      setVideoUrl(URL.createObjectURL(task.file));
      setVideoName(task.file.name);
      setVideoMeta(task.meta);
      runSlotsRef.current = task.config.slotBoxes;
    }
    runAbortRef.current = task.controller;
    setServerOwnsPersistence(task.backgroundEvents);
    setBackgroundSave(task.backgroundSave);
    setProcessing(task.running);
    if (task.id) {
      analysisIdRef.current = task.id;
      setBackendJobActive(true);
    }
    if (task.upload) setUploadProgress(task.upload);
    if (task.stage) {
      const initialStage = task.stage === "Connecting to the Python analysis service…";
      setRunNote(initialStage && task.progress
        ? `Python analysis · ${task.config.adaptiveTracking ? "adaptive 5–20 FPS" : task.config.allFrames ? "every source frame" : `${task.config.detectorFps ?? task.config.sampleFps} fps`}${task.upload && task.upload.uploadedBytes < task.upload.totalBytes ? " · upload continuing" : ""}`
        : initialStage && task.upload ? task.upload.uploadedBytes < task.upload.totalBytes
          ? "Uploading video to Python…" : "Upload complete. Python is preparing the first sample…"
          : task.stage);
    }
    if (task.live) { setLiveEvents(task.live.events); setLiveLog(task.live.log); }
    if (task.progress) {
      const { frame, done, total, skipped, elapsedSeconds, sourceFrames, estimatedTotal, framesComplete } = task.progress;
      const pace = elapsedSeconds / done;
      setProgress({ done, total, frame, skipped, processedFps: elapsedSeconds > 0 ? done / elapsedSeconds : null,
        etaSec: total > 0 ? Math.max(0, Math.round(pace * (total - done))) : null, sourceFrames, estimatedTotal, framesComplete });
      if (task.running) {
        setPlaybackTask(task);
        const video = videoRef.current;
        if (video?.paused) syncPlaybackRef.current(video.currentTime);
      }
    }
    if (task.report && task.report !== taskReportRef.current) {
      taskReportRef.current = task.report;
      setOutput(task.report);
      if (!task.backgroundEvents) legacyReportRef.current?.(task.report);
    }
    if (task.backgroundEvents && task.result) {
      const result = task.result;
      setOutput(current => current?.events === result.events && current.frames.length ? current : result);
      const save = task.backgroundSave;
      setRunNote(!save || save.saving ? "Analysis complete. The server is saving the report and event videos."
        : save.error ? `Analysis complete. Server save: ${save.error}`
        : `Analysis complete. The server saved ${save.savedEvents} event(s)${save.runId ? ` and report #${save.runId}` : ""}.`);
    }
    if (task.backgroundEvents && task.error && !task.running) {
      setRunNote(task.error instanceof Error ? task.error.message : "Analysis stopped.");
    }
  };
  useEffect(() => subscribeRackTask(task => taskUpdateRef.current(task)), []);

  useEffect(() => {
    const video = videoRef.current;
    if (followingAnalysis || !video || !playbackTask?.running || playbackTask.file !== sourceFileRef.current) return;
    video.playbackRate = 1;
    video.defaultPlaybackRate = 1;
    video.muted = true;
    void video.play().catch(() => {
      if (currentTaskRef.current === playbackTask && video.paused && !video.error) {
        setPlaybackError("Press play to start the footage.");
      }
    });
  }, [followingAnalysis, playbackTask, videoUrl]);

  useEffect(() => {
    const video = videoRef.current;
    if (!followingAnalysis || !video) return;
    video.pause();
    if (analysedThrough === undefined || video.readyState < 1 || video.seeking) return;
    const target = Math.min(analysedThrough, video.duration);
    if (!Number.isFinite(target)) return;
    // Finish decoding the previous seek before requesting a newer observation.
    // Keep its overlay until the video and the next observation can change together.
    if (Math.abs(video.currentTime - target) > .008) video.currentTime = target;
    else syncPlaybackRef.current(video.currentTime);
  }, [followingAnalysis, analysedThrough, settledSeek, videoMeta, videoUrl]);

  const onVideo = async (f: File | undefined) => {
    if (!f) return;
    if (processing || equipmentBusy || exporting || pushLive.isPending || (eventSaveBlocking && !pushedLive)) {
      toast("Finish saving the current event videos before loading another video.");
      return;
    }
    detailDownload.current?.abort();
    eventSaveRef.current = null;
    setEventSaveError("");
    setEvidenceWarning("");
    setReportSaveError("");
    setServerOwnsPersistence(false);
    setBackgroundSave(undefined);
    currentTaskRef.current = null;
    setPlaybackTask(null);
    setPlaying(false);
    setPlaybackError("");
    await dismissBackendJob();
    clearFinishedRackTask();
    sourceFileRef.current = f;
    let saved: SlotBox[] | undefined;
    let refs: EmptyReferences = {};
    try {
      const value: unknown = JSON.parse(localStorage.getItem(slotStorageKey(f)) ?? "null");
      if (validSlotBoxes(value)) saved = value;
      else if (value && typeof value === "object" && "boxes" in value && validSlotBoxes(value.boxes)) {
        saved = value.boxes;
        if ("emptyReferences" in value) refs = readReferences(value.emptyReferences, saved);
      }
    } catch { /* A new calibration can still be drawn or imported. */ }
    setEmptyRefs(refs);
    setSlotBoxes(saved ?? []);
    setSavedSlotBoxes(saved);
    setEditingSlots(false);
    setEditing(false);
    setActiveSlot(0);
    setSlotDraft(null);
    slotAnchor.current = null;
    runSlotsRef.current = undefined;
    setVideoUrl(URL.createObjectURL(f));
    setVideoName(f.name);
    setVideoMeta(null);
    setOutput(null);
    setLiveFrame(null);
    if (overlayRef.current) overlayRef.current.width = 0;
    setSavedRunId(null);
    setPushedLive(false);
    setVerdicts({});
  };

  // ---------- overlay ----------
  const idMap = output?.trackIdentity;

  const drawOverlay = (frame: FrameResult | null, vw: number, vh: number, idLabels?: Record<number, string>, forceMarks = false) => {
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
      zones.machines?.forEach((zone, i) => drawPoly(zone.points, "#a78bfa", "rgba(167,139,250,0.12)", zone.name, activeZone === i));
      drawPoly(zones.mirror, "#e5484d", "rgba(229,72,77,0.12)", "MIRROR · EXCLUDED", activeZone === "mirror");
    }
    const visibleBoxes = editingSlots ? slotBoxes : frame ? runSlotsRef.current : savedSlotBoxes;
    if ((showZones || editingSlots || forceMarks) && visibleBoxes) {
      g.font = `700 ${Math.max(11, vw / 140)}px monospace`;
      g.lineWidth = lw * 0.85;
      scaleSlotBoxes(visibleBoxes, vw, vh).forEach(([x0, y0, x1, y1], i) => {
        const color = editingSlots ? i === activeSlot ? "#ffd685" : "#60a5fa" : slotColor(frame, i);
        g.strokeStyle = g.fillStyle = color;
        g.strokeRect(x0, y0, x1 - x0, y1 - y0);
        g.fillText(String(i + 1), x0 + 1, y0 - 2);
      });
      if (editingSlots && slotDraft) {
        const [x0, y0, x1, y1] = scaleSlotBoxes([slotDraft], vw, vh)[0]!;
        g.strokeStyle = "#ffd685";
        g.strokeRect(x0, y0, x1 - x0, y1 - y0);
      }
    }
    if (!frame || frame.reused || editingSlots || (!showBoxes && !forceMarks)) return;
    const fs = Math.max(13, vw / 85);
    const displayed = steadyBoxes && !forceMarks ? frame.displayEquipment : undefined;
    for (const item of displayed ?? frame.equipment.map(det => ({ det, observedAt: frame.t, stale: false }))) {
      const d = item.det;
      const cx = (d.x0 + d.x1) / 2;
      const cy = (d.y0 + d.y1) / 2;
      const inR = pointInPolygon(cx, cy, mainScaled) || pointInPolygon(cx, cy, centerScaled);
      g.strokeStyle = item.stale ? "#94a3b8" : inR ? "#b6f09c" : "#ffb020";
      g.setLineDash(item.stale ? [8,6] : []);
      g.lineWidth = lw * 0.8;
      g.strokeRect(d.x0, d.y0, d.x1 - d.x0, d.y1 - d.y0);
      g.font = `600 ${fs * 0.8}px JetBrains Mono, monospace`;
      g.fillStyle = inR ? "#b6f09c" : "#ffb020";
      g.fillText(item.stale ? `Last seen ${fmtClock(item.observedAt)}` : `${d.cls === "barbell" ? "barbell " : ""}${Math.round(d.conf * 100)}%`, d.x0, Math.max(fs, d.y0 - 4));
      g.setLineDash([]);
    }
    if (frame.previewPeople) {
      for (const person of frame.previewPeople) {
        const label = previewPersonLabel(person, idLabels);
        const color = previewPersonColor(person, idLabels);
        g.strokeStyle = color;
        g.lineWidth = lw * 1.2;
        g.strokeRect(person.x0, person.y0, person.x1 - person.x0, person.y1 - person.y0);
        g.font = `800 ${fs}px Inter, sans-serif`;
        const tw = g.measureText(label).width + 14;
        g.fillStyle = color;
        g.fillRect(person.x0, Math.max(0, person.y0 - fs - 10), tw, fs + 8);
        g.fillStyle = "#fff";
        g.fillText(label, person.x0 + 7, Math.max(fs, person.y0 - 6));
      }
      return;
    }
    for (const pr of frame.persons) {
      const col = previewPersonColor(pr, idLabels);
      g.strokeStyle = col;
      g.lineWidth = lw * 1.2;
      g.strokeRect(pr.box[0], pr.box[1], pr.box[2] - pr.box[0], pr.box[3] - pr.box[1]);
      g.font = `800 ${fs}px Inter, sans-serif`;
      const base = previewPersonLabel(pr, idLabels);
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
    onMutate: () => setReportSaveError(""),
    mutationFn: async (args: Parameters<typeof api.saveLiveRun>[0]) => await api.saveLiveRun(args),
    onSuccess: (d) => {
      setSavedRunId(d.runId);
      void queryClient.invalidateQueries({ queryKey: ["state"] });
    },
    onError: (e) => {
      const message = e instanceof Error ? e.message : "Could not save this run to the console.";
      setReportSaveError(message);
      toast(message);
    },
  });

  const pushLive = useMutation({
    mutationFn: async (completedRun: PipelineOutput | undefined) => {
      const run = completedRun ?? output;
      if (processing && !completedRun) throw new Error("Event videos are still being prepared.");
      if (run?.frames.some(frame => frame.reused)) throw new Error("Run with Fast scan off before saving event evidence.");
      if (!run || !videoMeta || !analysisIdRef.current) throw new Error("Keep the analysed video loaded to save event videos.");
      if (!eventSaveRef.current) {
        const sources: string[] = [];
        const events = run.events
          .filter((event, index) => hasEventEvidence(event) && (completedRun || (verdicts[index] ?? "accepted") !== "rejected"))
          .map((event) => {
            const { windows, clip } = event;
            if (!windows?.length || !clip) throw new Error("The backend did not supply this event’s video.");
            sources.push(clip);
            return {
              t: event.t, kind: event.kind as "TAKE" | "RETURN" | "MISSING",
              trackId: event.trackId, identity: event.identity ?? null,
              suggestedMemberId: event.suggestedMemberId,
              takeId: event.takeId ?? undefined,
              durationSec: event.durationSec, points: event.points,
              slot: event.slot, carryTime: event.carryTime,
              clipStart: windows[0]!.start, clipEnd: windows[windows.length - 1]!.end, windows, equipment: "dumbbell" as const,
            };
          });
        if (!events.length) throw new Error("No TAKE, RETURN or MISSING events to save.");
        const payloadKey = `all-rack-live-event-batch:${videoName}:${events.map((e) =>
          `${e.kind}@${e.t.toFixed(2)}:${e.trackId ?? "x"}:${e.slot ?? "x"}${e.takeId === undefined ? "" : `:${e.takeId}`}`).join("|")}`;
        let requestId: string = randomId();
        try {
          const stored = sessionStorage.getItem(payloadKey);
          if (stored) requestId = stored;
          else sessionStorage.setItem(payloadKey, requestId);
        } catch { /* private mode */ }
        eventSaveRef.current = {
          request: { requestId, videoName: videoName.slice(0, 200), events },
          payloadKey,
          ids: null, uploaded: new Set(), sources,
        };
      }
      const save = eventSaveRef.current;
      if (!save.ids) {
        const result = await api.pushLiveEvents(save.request);
        if (result.ids.length !== save.request.events.length) throw new Error("Incomplete event save. Retry saving the videos.");
        save.ids = result.ids;
        void queryClient.invalidateQueries({ queryKey: ["state"] });
      }
      const sources = save.ids.map((id, index) => {
        const event = save.request.events[index];
        if (!id || !event) throw new Error("The event and video records do not match.");
        const clip = save.sources[index];
        if (!clip) throw new Error("The backend event video is unavailable.");
        return { id, clip };
      });
      const job = analysisIdRef.current;
      if (!job) throw new Error("The backend event video is unavailable.");
      try {
        await saveAnalysisClips(sources, job, save.uploaded, (index, total) => {
          setClipRecordLabel(`Saving event video ${index}/${total} — keep this tab open`);
        });
      } finally {
        void queryClient.invalidateQueries({ queryKey: ["state"] });
      }
      return { created: save.ids.length };
    },
    onSuccess: (result) => {
      setPushedLive(true);
      setEventSaveBlocking(false);
      setEventSaveError("");
      try {
        const key = eventSaveRef.current?.payloadKey;
        if (key) sessionStorage.removeItem(key);
      } catch { /* ignore */ }
      toast(`${result.created} event(s) saved with video. Review them in the Event Log.`);
      if (!keepReviewClipsRef.current) void dismissBackendJob();
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : "Could not save event videos.";
      setEventSaveError(message);
      toast(message);
      const partial = Boolean(eventSaveRef.current?.ids?.length);
      setEventSaveBlocking(partial && !(error instanceof ExpiredAnalysisVideo));
      if (!partial) eventSaveRef.current = null;
    },
    onSettled: () => {
      setClipRecordLabel("");
      void queryClient.invalidateQueries({ queryKey: ["state"] });
    },
  });

  // A legacy server delegates persistence to the browser. If navigation
  // detached the original component, finish that work when it reattaches.
  const restoredLegacyRef = useRef<string | null>(null);
  useEffect(() => {
    const task = activeRackTask();
    if (!task || task.running || task.backgroundEvents || !task.result || !task.id || !videoMeta
      || legacyReportRef.current || restoredLegacyRef.current === task.id) return;
    restoredLegacyRef.current = task.id;
    const report = task.result;
    const config = task.config;
    analysisIdRef.current = task.id;
    setBackendJobActive(true);
    setOutput(report);
    saveLive.mutate({
      runKey: task.background.runKey,
      sourceName: `Live Lab · ${task.file.name} · ${fmtClock(0)}–${fmtClock(report.duration)}`.slice(0, 200),
      videoName: task.file.name.slice(0, 200), rackFull: config.rackFull ?? full,
      holdSeconds: config.holdSeconds ?? hold, graceSeconds: config.graceSeconds ?? grace,
      sampleCount: report.sampleCount ?? report.frames.length, durationSec: Math.round(report.duration * 10) / 10,
      rawTransitions: report.rawTransitions, heldTransitions: report.heldTransitions,
      scoredPlus: report.scoredPlus, scoredMinus: report.scoredMinus,
      inconclusive: report.inconclusiveCount + report.unconfirmedCount, pending: report.pendingCount,
      netPoints: report.netPoints,
      events: report.events.map(({ t, kind, label, from, to, durationSec, points, scored, note }) =>
        ({ t, kind, label, from, to, durationSec, points, scored, note })),
    });
    keepReviewClipsRef.current = report.sampleCount !== undefined || report.events.some(hasReviewClip);
    const proposals = report.events.filter(canSaveEvent);
    const available = proposals.filter(hasEventEvidence);
    if (available.length < proposals.length) setEvidenceWarning(`${proposals.length - available.length} event video(s) could not be created.`);
    if (available.length && report.skipped === 0) pushLive.mutate(report);
    else if (!keepReviewClipsRef.current && report.sampleCount === undefined) void dismissBackendJob();
  }, [processing, videoMeta]);

  const runInference = async () => {
    if (runLockRef.current || processing) return;
    detailDownload.current?.abort();
    if (profileState !== 'ready') { toast('Load the saved CAM 04 zones before starting analysis.'); return; }
    if (equipmentBusy) { toast("Finish the plates video analysis first."); return; }
    if (pushLive.isPending || (eventSaveBlocking && !pushedLive)) {
      toast("Finish saving the event videos before starting another run.");
      return;
    }
    runLockRef.current = true;
    if (!recovery) liveRunKeyRef.current = randomId();
    eventSaveRef.current = null;
    setEventSaveBlocking(false);
    setEventSaveError("");
    setEvidenceWarning("");
    setReportSaveError("");
    const video = videoRef.current;
    const file = sourceFileRef.current;
    if (!file || !video || !videoMeta) {
      runLockRef.current = false;
      toast("Load a video first.");
      return;
    }
    if (!recovery) await dismissBackendJob();
    setRecovery(null);
    stopRef.current = false;
    setProcessing(true);
    setProgress(null);
    setUploadProgress(null);
    setRunNote("Connecting to the Python analysis service…");
    setLiveFrame(null);
    drawOverlay(null, videoMeta.w, videoMeta.h);
    setOutput(null);
    setPlaybackTask(null);
    setPlaybackError("");
    setLiveEvents([]);
    setLiveLog([]);
    setVerdicts({});
    setSavedRunId(null);
    setPushedLive(false);
    let completed = false;
    const config = recovery?.config ?? {
      sampleFps, ...(frameMode === "adaptive" ? { adaptiveTracking: true } : {}),
      ...(frameMode === "all" ? { allFrames: true } : {}),
      ...(typeof frameMode === "number" ? { detectorFps: frameMode } : {}),
      graceSeconds: grace, holdSeconds: hold, rackFull: full, confidence: rackConf,
      skipUnchanged: frameMode === "sampled" && skipUnchanged, personDetail, zones: readyZones(calibRef.current), slotBoxes: savedSlotBoxes,
      emptyReferences: savedSlotBoxes?.map(box => emptyRefs[referenceKey(box)] ?? null),
    };
    runSlotsRef.current = config.slotBoxes;
    const { w, h } = videoMeta;
    let reportSubmitted = false;
    const publishReport = (report: PipelineOutput & { width: number; height: number; duration: number; elapsedSeconds: number; skipped: number }) => {
      if (report.width !== w || report.height !== h) throw new Error("The backend and browser decoded different video dimensions.");
      if (reportSubmitted) return;
      const runKey = liveRunKeyRef.current;
      if (!runKey) throw new Error("Run key missing — start inference again.");
      reportSubmitted = true;
      setOutput(report);
      saveLive.mutate({
        runKey,
        sourceName: `Live Lab · ${videoName} · ${fmtClock(0)}–${fmtClock(report.duration)}`.slice(0, 200),
        videoName: videoName.slice(0, 200), rackFull: config.rackFull ?? full, holdSeconds: config.holdSeconds ?? hold,
        graceSeconds: config.graceSeconds ?? grace,
        sampleCount: report.sampleCount ?? report.frames.length, durationSec: Math.round(report.duration * 10) / 10,
        rawTransitions: report.rawTransitions, heldTransitions: report.heldTransitions,
        scoredPlus: report.scoredPlus, scoredMinus: report.scoredMinus,
        inconclusive: report.inconclusiveCount + report.unconfirmedCount, pending: report.pendingCount,
        netPoints: report.netPoints,
        events: report.events.map(({ t, kind, label, from, to, durationSec, points, scored, note }) =>
          ({ t, kind, label, from, to, durationSec, points, scored, note })),
      });
    };
    try {
      video.pause();
      if (!recovery) video.currentTime = 0;
      legacyReportRef.current = publishReport;
      taskReportRef.current = undefined;
      if (recovery?.interrupted) await retryAnalysis(recovery.id);
      const task = startRackTask(file, config, videoMeta, { runKey: liveRunKeyRef.current!, videoName: videoName.slice(0, 200) }, recovery?.id);
      runAbortRef.current = task.controller;
      await task.promise;
      if (!mountedRef.current) return;
      if (task.error) throw task.error;
      if (task.backgroundEvents) return;
      const id = task.id;
      const out = task.result;
      if (!out) throw new Error("Analysis ended without a result.");
      if (out.width !== w || out.height !== h) throw new Error("The backend and browser decoded different video dimensions.");
      completed = true;
      const proposed = out.events.filter(canSaveEvent);
      const evidenceReady = proposed.filter(hasEventEvidence);
      const missingEvidence = proposed.length - evidenceReady.length;
      const keepJobForEvidence = evidenceReady.length > 0 && out.skipped === 0;
      const keepJobForReview = out.events.some(hasReviewClip);
      keepReviewClipsRef.current = keepJobForReview || out.sampleCount !== undefined;
      if (missingEvidence) {
        setEvidenceWarning(`${missingEvidence} event video(s) could not be created. Those events cannot be added to the Event Log; available event videos can still be saved.`);
      }
      const keepJob = keepJobForEvidence || keepJobForReview || out.sampleCount !== undefined;
      if (keepJob && id) {
        analysisIdRef.current = id;
        setBackendJobActive(true);
      } else {
        analysisIdRef.current = null;
        setBackendJobActive(false);
        if (id) void releaseAnalysis(id);
      }
      setOutput(out);
      setSelFrame(0);
      const first = out.frames[0];
      if (first) {
        setLiveFrame(first);
        void seekVideo(video, first.t).then(() => drawOverlay(first, w, h, out.trackIdentity)).catch(() => drawOverlay(null,w,h));
      }
      const samples = out.sampleCount ?? out.frames.length;
      setRunNote(
        keepJobForReview
          ? `Python analysis finished · ${samples} samples in ${out.elapsedSeconds.toFixed(1)}s. Possible take/return clips are available for review.`
          : keepJobForEvidence
          ? `Python analysis finished · ${samples} samples in ${out.elapsedSeconds.toFixed(1)}s. Event videos are ready.`
          : `Python analysis finished · ${samples} samples in ${out.elapsedSeconds.toFixed(1)}s.`,
      );
      publishReport(out);
      // The Event Log gets the exact source excerpts as soon as a run completes.
      // These remain pending until an operator verifies the footage.
      if (keepJobForEvidence) pushLive.mutate(out);
    } catch (e) {
      if (e instanceof AnalysisConnectionError && !stopRef.current) {
        analysisIdRef.current = e.jobId;
        setBackendJobActive(true);
        setRecovery({ id: e.jobId, config, interrupted: e instanceof AnalysisInterruptedError });
        setRunNote(e.message);
        return;
      }
      if (recovery) {
        analysisIdRef.current = null;
        setBackendJobActive(false);
      }
      if (stopRef.current) {
        setRunNote(reportSubmitted ? "Stopped by operator after the report was prepared; event videos may be incomplete." : "Stopped by operator. No partial results were saved.");
        return;
      }
      toast(e instanceof Error ? e.message : "Inference failed on this device.");
      setRunNote(e instanceof Error ? e.message : "Inference failed.");
    } finally {
      if (!mountedRef.current) return;
      runAbortRef.current = null;
      runLockRef.current = false;
      if (!completed) {
        setLiveFrame(null);
        drawOverlay(null, videoMeta.w, videoMeta.h);
      }
      setProcessing(false);
      void queryClient.invalidateQueries({ queryKey: ACTIVE_ANALYSIS_QUERY });
    }
  };

  const inspectFrame = (idx: number) => {
    if (!output || !videoMeta) return;
    const f = output.frames[idx];
    if (!f) return;
    setSelFrame(idx);
    setLiveFrame(f);
    const v = videoRef.current;
    if (v) void seekVideo(v, f.t).then(() => {
      if (!v.seeking && Math.abs(v.currentTime - f.t) < 0.05) drawOverlay(f, videoMeta.w, videoMeta.h, idMap);
    }).catch(() => { drawOverlay(null, videoMeta.w, videoMeta.h); toast("Could not decode the selected frame."); });
    else drawOverlay(f, videoMeta.w, videoMeta.h, idMap);
  };

  const seekToEvent = (e: Pick<LiveEvent, "t">) => {
    if (!output || !videoMeta) return;
    if (!output.frames.length) {
      const video = videoRef.current;
      if (video && !processing) void seekVideo(video, e.t).catch(() => toast("Could not seek to the event."));
      return;
    }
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
      "time_sec,clock,event,slot,track,person_id,slots_from,slots_to,duration_sec,points,scored,verdict,note",
      ...output.events.map((e, i) => [e.t.toFixed(1), fmtClock(e.t), e.kind, e.slot == null ? "" : e.slot + 1, e.trackId ?? "", e.identity ?? "", e.from, e.to, e.durationSec ?? "", e.points, e.scored, verdicts[i] ?? "accepted", `"${e.note.replace(/"/g, '""')}"`].join(",")),
    ];
    if (output.frames.length) {
      rows.push("", "frame_t,slots_occupied,rack_raw,rack_detected,rack_counted,rack_smooth,rack_held,persons,carrying,carrying_person_ids,your_count,reused_detection");
      for (const [i, f] of output.frames.entries()) {
        rows.push([f.t.toFixed(1), f.slotsOccupied, f.rackRaw, f.rackDetected, f.rackCounted, f.rackSmooth, f.rackHeld, f.persons.length,
          `"${f.carryingIds.join(";")}"`, `"${f.carryingIds.map(id => output.trackIdentity[id] ?? "").join(";")}"`, humanCounts[i] ?? "", f.reused ?? false].join(","));
      }
    }
    downloadFile("all-rack-live-lab-results.csv", rows.join("\n"));
    toast(output.frames.length ? "Live Lab results and frame counts downloaded." : "Event report downloaded.");
  };

  const savableEvents = useMemo(() => {
    if (!output) return 0;
    return output.events.filter((event, index) => hasEventEvidence(event) && (verdicts[index] ?? "accepted") !== "rejected").length;
  }, [output, verdicts]);

  const funnel = useMemo(() => {
    if (!output || output.scoredPlus + output.scoredMinus > 0) return null;
    const d = output.diagnostics;
    const takes = output.events.filter((e) => e.kind === "TAKE").length;
    const orphanReturns = output.events.filter(e => e.kind === "RETURN" && !e.scored).length;
    const reasons: string[] = [];
    if (d.cam04SlotAppearance?.visibleSamples) {
      if (!d.cam04SlotAppearance.changes) {
        reasons.push("No lasting occupancy change was found at the calibrated CAM 04 rack positions.");
      }
    } else if (!output.physicalSlots) {
      reasons.push("Pickup and return detection is active. Calibrate the physical slots to label equipment positions.");
    } else if (!output.heldTransitions) {
      reasons.push(`No slot changed with ${hold}s of continuous visible evidence. Hidden or ambiguous slots are grey in the inspector.`);
    }
    if (output.unconfirmedCount) {
      reasons.push(`${output.unconfirmedCount} change(s) need review. Check the carrying transition and rack interaction against the source video.`);
    }
    const pending = output.events.filter(event => event.kind === "PENDING").length;
    if (takes > 0 && pending > 0) {
      reasons.push(`${pending} confirmed pickup(s) remained open. A missed re-rack needs proof that the pickup slot was still empty when the ${grace}s grace expired.`);
    }
    if (orphanReturns > 0) reasons.push(`${orphanReturns} return(s) need a matching take before they can score.`);
    return { d, reasons };
  }, [output, hold, grace]);

  const sel = liveFrame;
  const rememberedJob = rememberedAnalysis();
  const hasFrameDetails = Boolean(output?.frames.length);
  const progressPercent = progress
    ? inferencePercent(progress.done, progress.total, progress.framesComplete ?? !progress.sourceFrames) : null;
  const rackAppearance = output?.diagnostics.cam04SlotAppearance;
  const tracking = output?.diagnostics.tracking;
  const anotherServerJob = !!serverJob && recovery?.id !== serverJob.id;
  const runBlockedReason = processing ? "Analysis is running."
    : stopServerJob.isPending ? "Waiting for the server to stop the active run…"
    : equipmentBusy ? "Wait for the plates analysis to finish."
    : anotherServerJob ? "The server is busy with another run. This page checks automatically every 4 seconds."
    : rackStatus === "error" ? "Use Check service in step 1 to reconnect to the analysis server."
    : rackStatus !== "ready" ? "Connecting to the analysis server…"
    : profileState === "error" ? "Select Retry CAM 04 zones in step 1."
    : profileState !== "ready" ? "Loading CAM 04 zones…"
    : !videoMeta ? "Reading video metadata…"
    : editingSlots ? "Finish calibrating the rack slots before starting a run."
    : exporting ? "Wait for the video export to finish."
    : pushLive.isPending ? "Saving events…"
    : eventSaveBlocking && !pushedLive ? "Finish saving events from the previous run."
    : openReport.isPending ? "Opening the saved report…"
    : null;
  const canRun = runBlockedReason === null;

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
    if ((!editing && !editingSlots) || processing || !videoMeta) return;
    const pos = pointerNative(e);
    if (!pos) return;
    if (editingSlots) {
      videoRef.current?.pause();
      slotAnchor.current = [pos.native[0] / NATIVE_W, pos.native[1] / NATIVE_H];
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    const pts = scalePoly(zonePoints(calib, activeZone), videoMeta.w, videoMeta.h);
    const hitR = Math.max(14, videoMeta.w / 90);
    const hit = pts.findIndex(([x, y]) => Math.hypot(x - pos.vx, y - pos.vy) <= hitR);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (hit >= 0) {
      dragRef.current = { zone: activeZone, index: hit };
      return;
    }
    dragRef.current = null;
    setCalib((c) => withPoints(c, activeZone, [...zonePoints(c, activeZone), pos.native]));
  };

  const boxAtPointer = (e: React.PointerEvent<HTMLCanvasElement>): SlotBox | null => {
    const start = slotAnchor.current;
    const pos = pointerNative(e);
    if (!start || !pos) return null;
    const x = pos.native[0] / NATIVE_W;
    const y = pos.native[1] / NATIVE_H;
    return [Math.min(start[0], x), Math.min(start[1], y), Math.max(start[0], x), Math.max(start[1], y)];
  };

  const onCalibUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = null;
    if (!slotAnchor.current) return;
    const box = boxAtPointer(e);
    slotAnchor.current = null;
    setSlotDraft(null);
    if (!editingSlots || !box || !videoMeta || (box[2] - box[0]) * videoMeta.w < 3 || (box[3] - box[1]) * videoMeta.h < 3) return;
    const next = [...slotBoxes];
    next[activeSlot] = box;
    if (!validSlotBoxes(next, false)) { toast("Slot boxes must fit in the frame and cannot overlap."); return; }
    setSlotBoxes(next);
    setActiveSlot(Math.min(activeSlot + 1, 31));
  };

  const saveSlotBoxes = (boxes: SlotBox[]) => {
    const file = sourceFileRef.current;
    if (!file || !videoMeta || !validSlotBoxes(boxes)) { toast("Draw 32 separate slot boxes before saving."); return; }
    try {
      localStorage.setItem(slotStorageKey(file), JSON.stringify({ boxes, emptyReferences: readReferences(emptyRefs, boxes) }));
      setSavedSlotBoxes(boxes);
      setSlotBoxes(boxes);
      setEditingSlots(false);
      downloadFile("physical-slots.json", JSON.stringify({
        version: 1, width: videoMeta.w, height: videoMeta.h, boxes, emptyReferences: readReferences(emptyRefs, boxes),
      }, null, 2), "application/json");
      toast("Physical slots saved. Run analysis again to use them.");
    } catch {
      toast("The browser could not save the slot calibration.");
    }
  };

  const loadSlotBoxes = async (file: File | undefined) => {
    if (!file || !videoMeta) return;
    const source = sourceFileRef.current;
    try {
      const data = JSON.parse(await file.text());
      if (source !== sourceFileRef.current) return;
      if (data.version !== 1 || data.width !== videoMeta.w || data.height !== videoMeta.h || !validSlotBoxes(data.boxes)) {
        throw new Error("A physical-slots.json file must contain 32 non-overlapping boxes for this frame size.");
      }
      setEmptyRefs(readReferences(data.emptyReferences, data.boxes));
      setSlotBoxes(data.boxes);
      setEditing(false);
      setEditingSlots(true);
      setActiveSlot(0);
      setShowZones(true);
      videoRef.current?.pause();
      toast("Check the imported boxes against this camera view, then save them.");
    } catch (error) { toast(error instanceof Error ? error.message : "Could not load slot boxes."); }
  };

  const onCalibMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (editingSlots && slotAnchor.current) { setSlotDraft(boxAtPointer(e)); return; }
    const drag = dragRef.current;
    if (!drag || !editing) return;
    const pos = pointerNative(e);
    if (!pos) return;
    setCalib(c => withPoints(c, drag.zone, zonePoints(c, drag.zone).map((p, i) => i === drag.index ? pos.native : p)));
  };

  const saveCalibration = () => {
    const missing = (Object.keys(ZONE_LABEL) as FixedZone[]).filter((id) => calib[id].length < 3);
    if (missing.length) {
      toast(`${missing.map((id) => ZONE_LABEL[id]).join(", ")} needs at least 3 corners.`);
      return;
    }
    if (!validMachines(calib.machines ?? [])) { toast("Each machine zone needs a name and at least 3 corners."); return; }
    localStorage.setItem(CALIB_KEY, JSON.stringify(calib));
    if (profileSignature.current) localStorage.setItem(CAM04_OVERRIDE_KEY, JSON.stringify({ profile: profileSignature.current, zones: calib }));
    downloadFile("calibration.json", JSON.stringify({ native: { w: NATIVE_W, h: NATIVE_H }, ...calib }, null, 2), "application/json");
    toast("Calibration saved in this browser. calibration.json was downloaded — the next run uses these zones.");
  };

  const onLoadCalibFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const v = JSON.parse(await file.text()) as Partial<LabZones> & { zones?: unknown; width?: number; height?: number };
      if (v.zones !== undefined && validMachines(v.machines) && videoMeta) {
        if (v.width !== videoMeta.w || v.height !== videoMeta.h) throw new Error("Review machine zones on a video with matching dimensions.");
        setCalib(current => ({ ...current, machines: v.machines }));
        setActiveZone("rackMain"); setEditing(true); setEditingSlots(false); setShowZones(true);
        toast("Machine zones imported. Review their alignment, then Save calibration.");
        return;
      }
      if (!isPoly(v.rackMain) || !isPoly(v.rackCenter) || !isPoly(v.mirror)) {
        toast("That file needs rackMain, rackCenter, and mirror, each a list of [x, y] points.");
        return;
      }
      if (v.machines !== undefined && !validMachines(v.machines)) { toast("Invalid named machine polygon."); return; }
      const next: LabZones = { rackMain: v.rackMain, rackCenter: v.rackCenter, mirror: v.mirror, machines: v.machines ?? [] };
      setActiveZone("rackMain");
      setCalib(next);

      setEditing(true);
      setEditingSlots(false);
      setShowZones(true);
      toast("Calibration imported. Review its alignment, then Save calibration.");
    } catch {
      toast("Could not read that calibration file.");
    }
  };

  useEffect(() => {
    if (!videoMeta) return;
    const video = videoRef.current;
    if (video && !editing && !editingSlots) syncPlaybackRef.current(video.currentTime);
    else drawOverlay(null, videoMeta.w, videoMeta.h, idMap);
  }, [calib, editing, activeZone, videoMeta, sel, showZones, showBoxes, steadyBoxes, editingSlots, activeSlot, slotBoxes, slotDraft, savedSlotBoxes, output, processing, playing]);

  syncPlaybackRef.current = (mediaTime) => {
    if (!videoMeta || (followingAnalysis && videoRef.current?.seeking)) return;
    const task = currentTaskRef.current;
    const savedFrames = output?.frames.length ? output.frames : null;
    const rows = savedFrames ?? task?.previewFrames;
    const dense = task?.config.allFrames || task?.config.detectorFps;
    const tolerance = !savedFrames && dense ? 0.075 : Math.min(0.5, 1 / (task?.config.sampleFps ?? sampleFps));
    const frame = rows ? matchingAnalysedFrame(rows, mediaTime, tolerance) : null;
    setLiveFrame(frame);
    drawOverlay(frame, videoMeta.w, videoMeta.h, idMap);
  };

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playing || followingAnalysis) return;
    let frameId = 0;
    if (typeof video.requestVideoFrameCallback === "function") {
      const update = (_now: number, frame: VideoFrameCallbackMetadata) => {
        syncPlaybackRef.current(frame.mediaTime);
        frameId = video.requestVideoFrameCallback(update);
      };
      frameId = video.requestVideoFrameCallback(update);
      return () => video.cancelVideoFrameCallback(frameId);
    }
    const update = () => {
      syncPlaybackRef.current(video.currentTime);
      frameId = requestAnimationFrame(update);
    };
    frameId = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frameId);
  }, [videoUrl, playing, followingAnalysis]);

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Evaluation &amp; Testing — Live Model Lab</h1>
          <p className="sub">Test both camera angles on this page: CAM 04 dumbbell-rack carrying and scoring, plus your plates / machines feed with zone-based plate checks — all analysed locally</p>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "flex-end" }}>
          <span className="chip blue">CAM 04 · cam04cctv-v1 · carrying &amp; rack slots</span>
          <span className="chip amber">Plates &amp; machines · weight-plate detections</span>
        </div>
      </div>
      {rememberedJob && !output && !processing && !equipmentBusy && (
        <div className="card" style={{ padding: 16, marginBottom: 14 }}>
          <button className="btn sm" disabled={openReport.isPending} onClick={() => openReport.mutate(rememberedJob)}>
            {openReport.isPending ? "Opening report…" : "Open last server report"}
          </button>
          {openReport.error && <p role="alert">{openReport.error.message}</p>}
        </div>
      )}
      {serverJob && !processing && !equipmentBusy && (
        <div id="active-analysis" tabIndex={-1} className="card" style={{ padding: 16, marginBottom: 14 }}>
          <p role="status" className="sub" style={{ marginBottom: 8 }}>
            <b>{serverJob.equipmentOnly ? "Plates analysis" : "Rack analysis"}</b>
            {serverJob.status === "stopping" ? " · Stopping on the server…"
              : serverJob.status === "uploading"
                ? ` · Uploading · ${(serverJob.receivedBytes / 1048576).toFixed(1)}${serverJob.totalBytes ? ` / ${(serverJob.totalBytes / 1048576).toFixed(1)}` : ""} MiB received`
                : serverJob.total > 0
                  ? ` · ${serverJob.done} / ${serverJob.total} samples${serverJob.done === serverJob.total ? " · Preparing results" : ""}`
                  : " · Waiting for the first sample"}
            {isRememberedAnalysis(serverJob.id) && " · Started in this tab"}
          </p>
          <button className="btn red sm" disabled={serverJob.status === "stopping" || stopServerJob.isPending}
            onClick={() => {
              if (window.confirm("Stop this server job? Any unsaved results from this run will be discarded.")) {
                stopServerJob.mutate(serverJob.id);
              }
            }}>
            {serverJob.status === "stopping" || stopServerJob.isPending ? "Stopping…" : "Stop server job"}
          </button>
        </div>
      )}

      <div className="card" style={{ padding: "13px 18px", marginBottom: 14, fontSize: 12.5, lineHeight: 1.65, color: "var(--ink2)" }}>
        Use <b>camera 1 (CAM 04)</b> for dumbbell take/return scoring — carrying near the rack drives events; 32 slots give rack state.
        Use <b>camera 2 (plates &amp; machines)</b> for a separate angle: outline bench, machine and plate-rack polygons on that feed, then count visible plates per zone.
        Finish plate analysis before starting another CAM 04 run (or vice versa).
      </div>

      <div className="grid-2" style={{ marginBottom: 14 }}>
        <div style={{ display: "grid", gap: 14 }}>
          <div className="card">
            <div className="card-head"><div><h3>1 · Model Weights</h3><p className="sub">Models run in the local Python service</p></div>
              <span className={`chip ${rackStatus === "ready" ? "green" : rackStatus === "error" ? "red" : "gray"}`}>{rackStatus === "ready" ? "Python service ready" : rackStatus === "error" ? "Service unavailable" : "Checking…"}</span>
            </div>
            <div style={{ padding: "0 18px 16px" }}>
              <p className="sub">{rackInfo}</p>
              <p className="sub" role={profileState === 'error' ? 'alert' : undefined}>{profileNote}</p>
              {profileState === 'error' && <button type="button" className="btn ghost sm" onClick={() => setProfileAttempt(n => n+1)}>Retry CAM 04 zones</button>}
              <button className="btn ghost sm" disabled={rackStatus === "loading"} onClick={() => void checkService()}>Check service</button>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><div><h3>4 · Pipeline Parameters</h3><p className="sub">CAM 04 carrying run — same models and rules as batch</p></div></div>
            <div style={{ padding: "0 18px 16px" }}>
              <div className="set-row"><div><b>Rack capacity (full)</b><span>Diagnostics only now — the total-count series on the timeline is clamped at this; events come from carrying transitions · the counted total still excludes held-in-hand items and double boxes · the funnel reports the total&apos;s numbers after a run for comparison</span></div>
                <span className="num-input"><input type="number" aria-label="Rack capacity for this run" value={full} readOnly /><em>units</em></span></div>
              <div className="set-row"><div><b>Flicker hold time</b><span>Confirmation hold from Settings; empty-slot evidence still requires at least 10 seconds</span></div>
                <span className="num-input"><input type="number" aria-label="Flicker hold time for this run" value={hold} readOnly /><em>sec</em></span></div>
              <div className="set-row"><div><b>Re-rack grace period</b><span>When this expires the TAKER scores −1 · whoever re-racks scores +1 whenever it happens — returns have no time limit</span></div>
                <span className="num-input"><input type="number" min={10} max={900} step={1} aria-label="Grace period for this run" value={grace} onChange={(e) => setGrace(Number(e.target.value))} /></span></div>
              <div className="set-row"><div><b>Carrying window</b><span>Time window for associating carrying with nearby slot evidence</span></div>
                <span className="num-input"><input type="number" aria-label="Carrying confirmation window in seconds" min={1} max={30} value={carryWindow} readOnly /><em>sec</em></span></div>
              <div className="set-row"><div><b>Carry-hold</b><span>New carrying state must hold this long · 1-sample gaps forgiven</span></div>
                <span className="num-input"><input type="number" aria-label="Carry hold time in seconds" min={1} max={10} step={0.5} value={carryHold} readOnly /><em>sec</em></span></div>
              <div className="set-row"><div><b>Frame processing</b><span>Adaptive mode tracks people at 5 FPS, increases to 10 near the rack and up to 20 during contact, overlap or tracking loss. Event checks stay at 5 FPS.</span></div>
                <select aria-label="Frame processing mode" value={frameMode} disabled={processing}
                  onChange={e => {
                    const value = e.target.value;
                    const mode = value === "20" ? 20 : value === "30" ? 30 : value === "all" ? "all" : value === "adaptive" ? "adaptive" : "sampled";
                    setFrameMode(mode);
                    if (mode === "adaptive") setSampleFps(5);
                    if (mode !== "sampled") setSkipUnchanged(false);
                  }}>
                  <option value="sampled">Sampled frames</option>
                  <option value="adaptive">Adaptive 5–20 FPS</option>
                  <option value="20">20 FPS target</option><option value="30">30 FPS target</option>
                  <option value="all">Every source frame</option>
                </select></div>
              <div className="set-row"><div><b>Event cadence</b><span>Event tracking and scoring samples per second. In sampled mode this is also the detector rate.</span></div>
                <span className="num-input"><input type="number" aria-label="Sampling rate in frames per second" min={0.5} max={5} step={0.5} value={sampleFps} disabled={processing || frameMode === "adaptive"} onChange={(e) => setSampleFps(Number(e.target.value))} /><em>fps</em></span></div>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
                <input type="checkbox" checked={personDetail} disabled={processing} onChange={event => setPersonDetail(event.target.checked)} />
                Track people more frequently near the rack
              </label>
              <div className="set-row"><div><b>Skip unchanged frames</b><span>Fast scan reuses detections when fewer than 1% of pixels in the reduced image change enough. Small movements can be skipped. Keep this off when checking pickups or saving event evidence.</span></div>
                <label style={{ display: "inline-flex", gap: 6, alignItems: "center", flex: "none", fontSize: 12.5, fontWeight: 600 }}>
                  <input type="checkbox" aria-label="Skip unchanged frames during a run" checked={frameMode === "sampled" && skipUnchanged} disabled={processing || frameMode !== "sampled"} onChange={(e) => setSkipUnchanged(e.target.checked)} /> Fast scan
                </label></div>
              <div className="set-row"><div><b>Rack confidence</b><span>cam04cctv-v1 equipment threshold — saved in Settings and sent to Python</span></div>
                <span className="num-input"><input type="number" aria-label="Rack detection confidence threshold" min={0.05} max={0.9} step={0.05} value={rackConf} readOnly /></span></div>
              <div className="set-row"><div><b>Person confidence</b><span>Person detector threshold (Python: 0.4, mirror fix)</span></div>
                <span className="num-input"><input type="number" aria-label="Person detection confidence threshold" min={0.05} max={0.9} step={0.05} value={personConf} readOnly /></span></div>
              <div className="set-row"><div><b>Run coverage</b><span>Every run analyses the whole video, from 0:00 to the end. Processing time is estimated during the run; press Stop if you only need a look at part of it (a stopped run scores nothing).</span></div>
                <span className="chip gray" style={{ flex: "none" }}>Whole video</span></div>
              <p style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.6, marginTop: 10 }}>
                The progress line shows measured Python processing time per sample.
              </p>
            </div>
          </div>
        </div>

        <div style={{ display: "grid", gap: 14 }}>
          <div className="card">
            <div className="card-head">
              <div><h3>2 · CAM 04 — Dumbbell rack</h3><p className="sub">Primary angle · carrying, slots and compliance scoring</p></div>
              <span className="chip blue">Camera 1</span>
            </div>
            <div style={{ padding: "0 18px 18px" }}>
              <label className="drop">
                <input type="file" accept="video/*" className="hidden" aria-label="Upload a CAM 04 test video"
                  onChange={(e) => onVideo(e.target.files?.[0])} />
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 20h16" /></svg>
                <b>Drop CAM 04 video here, or tap to browse</b>
                <span>MP4 / MOV / MKV · whole-video inference on this device via the Python service</span>
              </label>
              {videoUrl && (
                <div style={{ marginTop: 12 }}>
                  <div className="live-stage">
                    <video ref={videoRef} src={videoUrl} controls={!followingAnalysis} preload="auto" playsInline
                      onLoadedMetadata={(e) => {
                        const v = e.currentTarget;
                        setVideoMeta({ dur: v.duration || 0, w: v.videoWidth || 1280, h: v.videoHeight || 720 });
                      }}
                      onPlay={(e) => {
                        if (followingAnalysis) { e.currentTarget.pause(); return; }
                        setPlaying(true);
                        setPlaybackError("");
                      }}
                      onPause={() => setPlaying(false)}
                      onEnded={() => setPlaying(false)}
                      onError={() => setPlaybackError("The browser could not play this video.")}
                      onSeeked={(e) => {
                        const time = e.currentTarget.currentTime;
                        if (!editing && !editingSlots) syncPlaybackRef.current(time);
                        if (followingAnalysis) setSettledSeek(time);
                      }} />
                    <canvas ref={overlayRef}
                      className={`live-overlay${(editing || editingSlots) && !processing ? " editing" : ""}`}
                      aria-label={editingSlots ? "Physical slot calibration. Drag to draw the selected slot." : editing ? "Calibration overlay. Click to add a corner of the selected zone. Drag a corner to move it." : "Detection overlay: rack zones, mirror exclusion zone, dumbbell boxes and person tracks"}
                      onPointerDown={onCalibDown}
                      onPointerMove={onCalibMove}
                      onPointerUp={onCalibUp}
                      onPointerCancel={() => { dragRef.current = null; slotAnchor.current = null; setSlotDraft(null); }} />
                  </div>
                  {playbackError && <p className="sub" role="status">{playbackError}</p>}
                  {processing && <div style={{ marginTop: 8 }}>
                    <div className="sample-btns" aria-label="Video preview mode">
                      <button type="button" className={`btn sm ${followingAnalysis ? "" : "ghost"}`}
                        aria-pressed={followingAnalysis} onClick={() => setPreviewMode("analysis")}>Follow analysis</button>
                      <button type="button" className={`btn sm ${followingAnalysis ? "ghost" : ""}`}
                        aria-pressed={!followingAnalysis} onClick={() => setPreviewMode("footage")}>Footage</button>
                    </div>
                    <p className="sub" role="status" style={{ marginTop: 6 }}>{progress
                      ? followingAnalysis ? `Analysis through ${fmtClock(progress.frame.t)} · preview updates as frames are analysed.`
                        : `Analysis through ${fmtClock(progress.frame.t)} · footage plays at 1×.`
                      : "Live analysis starts after the upload finishes."}</p>
                  </div>}
                  <p style={{ fontSize: 12, color: "var(--muted)", fontWeight: 600, marginTop: 8 }}>
                    {videoName}{videoMeta ? ` · ${fmtClock(videoMeta.dur)} long · ${videoMeta.w}×${videoMeta.h}` : ""}
                    {sel ? ` · showing ${fmtClock(sel.t)}${sel.reused ? " (reused detections)" : ""} — slots ${sel.slotsOccupied}/32 occupied · rack raw ${sel.rackRaw} · held ${sel.rackHeld} · ${sel.previewPeople?.length ?? sel.persons.length} person(s) · carrying: ${sel.carryingIds.length ? carryingLabels(sel, idMap) : "none"}` : ""}
                  </p>
                  <SlotStrip frame={sel} />
                  <div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 12.5, marginTop: 6 }}>
                    <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={showBoxes} onChange={(e) => setShowBoxes(e.target.checked)} /> Detection boxes</label>
                    <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={steadyBoxes} onChange={e => setSteadyBoxes(e.target.checked)} /> Stabilise equipment boxes</label>
                    <span className="muted">Dashed boxes show the last observation for up to 2 seconds.</span>
                    <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={showZones} onChange={(e) => setShowZones(e.target.checked)} /> Rack + mirror zones</label>
                  </div>
                  <div style={{ marginTop: 12, display: "grid", gap: 8 }}>
                    <div className="sample-btns">
                      <button type="button" className={`btn sm ${editing ? "" : "ghost"}`} disabled={!videoMeta || processing} onClick={() => { setEditingSlots(false); setEditing((v) => !v); setShowZones(true); }}>
                        {editing ? "Done editing zones" : "Edit rack, mirror and machines"}
                      </button>
                      <button type="button" className={`btn sm ${editingSlots ? "" : "ghost"}`} disabled={!videoMeta || processing || exporting} onClick={() => {
                        setEditing(false);
                        setEditingSlots(!editingSlots);
                        setShowZones(true);
                        videoRef.current?.pause();
                      }}>{editingSlots ? "Close slot editor" : "Calibrate 32 rack slots"}</button>
                      <button type="button" className="btn ghost sm" disabled={!videoMeta || processing || exporting} onClick={() => slotFileRef.current?.click()}>Import physical slots</button>
                      <input ref={slotFileRef} type="file" accept="application/json,.json" className="hidden" aria-label="Import physical slots" onChange={(e) => { void loadSlotBoxes(e.target.files?.[0]); e.currentTarget.value = ""; }} />
                      <button type="button" className="btn ghost sm" onClick={() => calibFileRef.current?.click()}>Load calibration.json</button>
                      <input ref={calibFileRef} type="file" accept="application/json,.json" className="hidden" aria-label="Load a calibration.json file" onChange={(e) => { void onLoadCalibFile(e.target.files?.[0]); e.currentTarget.value = ""; }} />
                    </div>
                    {editingSlots ? (
                      <div style={{ display: "grid", gap: 8 }}>
                        <p className="muted" style={{ fontSize: 12.5 }}>Pause on a clear rack frame. Draw a tight box around each dumbbell’s resting position. Leave space between neighbouring boxes. Select a slot to redraw it. On a frame where that slot is clearly empty, capture its empty reference. Slots without an empty reference can still show occupied or unknown.</p>
                        <div className="sample-btns">
                          <label>Slot <select value={activeSlot} onChange={(e) => setActiveSlot(Number(e.target.value))}>
                            {Array.from({ length: Math.min(32, slotBoxes.length + 1) }, (_, i) =>
                              <option key={i} value={i}>{i + 1}{slotBoxes[i] ? " · drawn" : ""}</option>)}
                          </select></label>
                          <button type="button" className="btn ghost sm" disabled={!slotBoxes[activeSlot]} onClick={() => {
                            const box = slotBoxes[activeSlot], video = videoRef.current;
                            if (!box || !video || video.readyState < 2) return;
                            video.pause();
                            const patch = slotPatch(video, box, document.createElement("canvas"));
                            if (patch.length) setEmptyRefs(refs => ({ ...refs, [referenceKey(box)]: patch }));
                          }}>{slotBoxes[activeSlot] && emptyRefs[referenceKey(slotBoxes[activeSlot]!)] ? "Replace empty reference" : "Mark selected slot visibly empty on this frame"}</button>
                          <button type="button" className="btn ghost sm" disabled={slotBoxes.length === 0} onClick={() => { setSlotBoxes(slotBoxes.slice(0, -1)); setActiveSlot(slotBoxes.length - 1); }}>Remove last box</button>
                          <button type="button" className="btn sm" disabled={!validSlotBoxes(slotBoxes)} onClick={() => saveSlotBoxes(slotBoxes)}>Save slots ({slotBoxes.length}/32)</button>
                        </div>
                      </div>
                    ) : <p className="muted" style={{ fontSize: 12.5 }}>{savedSlotBoxes ? "32 physical slots saved for this video." : "Slot IDs stay unknown until physical slots are calibrated."}</p>}
                    {editing && (
                      <>
                        <p style={{ fontSize: 12.5, color: "var(--ink2)", lineHeight: 1.55 }}>
                          Select a zone, then click the frame to add corners. Drag a corner to move it. The main rack should stop at the rack — the built-in polygon runs to the bottom of the frame, which includes the floor. A zone needs at least 3 corners. Save keeps it in this browser and downloads <b>calibration.json</b>. These polygons define the rack and mirror areas.
                        </p>
                        <div className="sample-btns">
                          {(["rackMain", "rackCenter", "mirror"] as FixedZone[]).map((id) => (
                            <button type="button" key={id} className={`btn sm ${activeZone === id ? "" : "ghost"}`} onClick={() => setActiveZone(id)}>
                              {ZONE_LABEL[id]} ({calib[id].length})
                            </button>
                          ))}
                          {calib.machines?.map((zone, i) => <button key={i} type="button" className={activeZone === i ? "btn sm" : "btn ghost sm"} onClick={() => setActiveZone(i)}>{zone.name} · {zone.type} ({zone.points.length})</button>)}
                          <input aria-label="Machine zone name" placeholder="Zone name" value={machineName} maxLength={60} onChange={e => setMachineName(e.target.value)} />
                          <select aria-label="Machine zone type" value={machineType} onChange={e => setMachineType(e.target.value as MachineZone["type"])}><option value="bench">Bench</option><option value="machine">Machine</option></select>
                          <button type="button" className="btn sm" disabled={!machineName.trim()} onClick={() => {
                            setActiveZone(calib.machines?.length ?? 0);
                            setCalib(c => ({ ...c, machines: [...(c.machines ?? []), { name: machineName.trim(), type: machineType, points: [] }] }));
                            setMachineName("");
                          }}>Add zone</button>
                          {typeof activeZone === "number" && <button type="button" className="btn ghost sm" onClick={() => {
                            setCalib(c => ({ ...c, machines: c.machines?.filter((_, i) => i !== activeZone) }));
                            setActiveZone("rackMain");
                          }}>Remove zone</button>}
                          <button type="button" className="btn ghost sm" onClick={() => setCalib((c) => withPoints(c, activeZone, zonePoints(c, activeZone).slice(0, -1)))}>Undo point</button>
                          <button type="button" className="btn ghost sm" onClick={() => setCalib((c) => withPoints(c, activeZone, []))}>Clear {typeof activeZone === "number" ? calib.machines?.[activeZone]?.name : ZONE_LABEL[activeZone]}</button>
                          <button type="button" className="btn ghost sm" disabled={profileState !== 'ready'} onClick={() => { setActiveZone("rackMain"); setCalib(profileZones.current ?? defaultCalibration()); }}>Reset to camera profile</button>
                          <button type="button" className="btn sm" onClick={saveCalibration}>Save calibration</button>
                        </div>
                      </>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: 9, marginTop: 12, flexWrap: "wrap" }}>
                    <button className="btn" disabled={!canRun} aria-describedby={!canRun && !processing ? "run-blocked" : undefined} onClick={() => void runInference()}>
                      <svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5-13-7.5z" /></svg>
                      {processing ? "Running…" : recovery ? recovery.interrupted ? "Retry saved video" : "Resume analysis" : "Run Live Inference"}
                    </button>
                    {processing && <button className="btn red" onClick={() => { stopRef.current = true; runAbortRef.current?.abort(); }}>Stop run</button>}
                    {backendJobActive && !processing && !serverOwnsPersistence && (
                      <button className="btn ghost" disabled={pushLive.isPending} onClick={() => void dismissBackendJob().then(() => toast("Server analysis deleted — no more backend requests for this run."))}>
                        Delete server analysis
                      </button>
                    )}
                  </div>
                  {backendJobActive && !processing && (
                    <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>
                      {recovery ? "Keep this video open. Resume analysis reconnects to the existing job."
                        : <>Run complete. Reopen the saved report in this tab to access its video and review clips while the server copy is retained.</>}
                    </p>
                  )}
                  {!processing && runBlockedReason && (
                    <div id="run-blocked" className="sub" role="status" style={{ marginTop: 8 }}>
                      {runBlockedReason}
                      {anotherServerJob && !equipmentBusy && (
                        <button type="button" className="btn ghost sm" style={{ marginLeft: 8 }} onClick={() => {
                          const banner = document.getElementById("active-analysis");
                          banner?.focus({ preventScroll: true });
                          banner?.scrollIntoView({ block: "center" });
                        }}>View active run</button>
                      )}
                    </div>
                  )}
                  {videoMeta && canRun && (frameMode !== "sampled" ? <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>
                    {frameMode === "adaptive" ? "Tracking speed adapts to activity. Events are checked five times per second." : frameMode === "all" ? "Every source frame will be analysed." : `The detector targets ${frameMode} source frames per second, where available.`} Processing time is estimated during the run.
                  </p> : (() => {
                    const frames = Math.max(0, Math.round(videoMeta.dur * Math.max(0.5, sampleFps)));
                    return (
                      <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>
                        A run covers the whole video — about {frames} frames at {sampleFps} fps. The time estimate appears during processing.
                      </p>
                    );
                  })())}
                  {processing && uploadProgress && uploadProgress.uploadedBytes < uploadProgress.totalBytes && (
                    <div style={{ marginTop: 12 }}>
                      <div className="progress" role="progressbar" aria-label="Video upload progress"
                        aria-valuemin={0} aria-valuemax={uploadProgress.totalBytes} aria-valuenow={uploadProgress.uploadedBytes}>
                        <i style={{ width: `${Math.floor(uploadProgress.uploadedBytes / Math.max(1, uploadProgress.totalBytes) * 100)}%`, animation: "none", transform: "none" }} />
                      </div>
                      <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 6 }}>
                        Upload {Math.floor(uploadProgress.uploadedBytes / Math.max(1, uploadProgress.totalBytes) * 100)}%
                        {` · ${(uploadProgress.uploadedBytes / 1024 ** 2).toFixed(1)} / ${(uploadProgress.totalBytes / 1024 ** 2).toFixed(1)} MiB received`}
                        {` · chunk ${uploadProgress.chunk}/${uploadProgress.totalChunks} · ${fmtClock(Math.floor(uploadProgress.elapsedSeconds))} elapsed`}
                      </p>
                    </div>
                  )}
                  {processing && progress && (
                    <div style={{ marginTop: 12 }}>
                      <div className="progress" role="progressbar" aria-label="Inference progress"
                        aria-valuemin={progressPercent == null ? undefined : 0}
                        aria-valuemax={progressPercent == null ? undefined : 100}
                        aria-valuenow={progressPercent ?? undefined}>
                        <i style={progressPercent == null ? undefined : {
                          width: `${progressPercent}%`, animation: "none", transform: "none" }} />
                      </div>
                      <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 6 }}>
                        {progress.sourceFrames ? "Analysed frame" : "Sample"} {progress.done}{progress.total > 0 ? ` / ${progress.estimatedTotal ? "~" : ""}${progress.total}` : ""} · video time {fmtClock(progress.frame.t)}
                        {progress.processedFps != null ? ` · ${progress.processedFps.toFixed(2)} frames processed per second` : ""}
                        {progress.skipped > 0 ? ` · ${progress.skipped} unchanged frame(s) skipped the model` : ""}
                        {progress.etaSec != null && progress.etaSec > 0 ? ` · about ${fmtClock(progress.etaSec)} left` : ""}
                      </p>
                    </div>
                  )}
                  {runNote && <p style={{ fontSize: 12.5, color: "var(--ink2)", lineHeight: 1.6, marginTop: 10 }}>{runNote}</p>}
                </div>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-head"><div><h3>Run Log</h3><p className="sub">Python analysis log</p></div></div>
            <div style={{ padding: "0 18px 18px" }}>
              <div className="logbox" role="log" aria-label="Live lab run log">
                {output ? output.log.join("\n") : processing ? (liveLog.join("\n") || "Waiting for analysis updates…") : anotherServerJob ? "The server is busy. See the active run above for progress." : "No live run yet. Load the model, pick a video, and press “Run Live Inference” — the whole video is analysed. Nothing here is pre-filled."}
              </div>
              {processing && !output && (
                <div style={{ marginTop: 12 }} aria-live="polite">
                  <b>Live events · provisional</b>
                  <p className="sub">Events may change as more evidence arrives. Final results and scoring are available after analysis.</p>
                  {liveEvents.length ? liveEvents.map((event, index) => (
                    <div key={`${event.kind}-${event.t}-${index}`} style={{ padding: "7px 0", borderBottom: "1px solid var(--line)" }}>
                      <span className="mono">{fmtClock(event.t)}</span>{" · "}{event.label}
                      {event.trackId != null ? ` · ${previewPersonLabel(event)}` : ""}
                    </div>
                  )) : <p className="sub">No events detected yet.</p>}
                </div>
              )}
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
                    <b>This live run</b> (Python service): {output.sampleCount ?? output.frames.length} samples · {output.rawTransitions} raw slot change(s) · {output.heldTransitions} confirmed slot flip(s). Use the same calibration and sample rate to compare these runs.
                  </p>
                )}
                {compare && !output && <p style={{ fontSize: 12.5, color: "var(--ink2)" }}><b>{compare.name}</b>: {compare.samples} samples · {compare.transitions} raw transitions · counts {compare.min}–{compare.max}. Run live inference to compare against it.</p>}
              </div>
            </div>
          </div>

          <EquipmentVideo
            stepLabel="3"
            cameraName="Plates & machines"
            disabled={processing || exporting || pushLive.isPending || (!!serverJob && !equipmentBusy)}
            modelReady={rackStatus === "ready"}
            onBusy={setEquipmentBusy}
          />
        </div>
      </div>

      {output && (
        <div>
          {output.analyzedFrames != null && <p className="sub">{output.analyzedFrames} source frames analysed · {output.sampleCount ?? output.frames.length} event-rule samples</p>}
          {!!tracking?.personUpdates && (
            <details className="card" style={{ padding: 14, marginBottom: 14 }}>
              <summary style={{ cursor: "pointer" }}>Tracking diagnostics · {tracking.possibleHandoffs} possible ID changes</summary>
              <p className="sub">{tracking.personUpdates} tracker updates · {tracking.assignedBoxes} assigned boxes ({tracking.weakBoxes} low confidence) · {tracking.unassignedBoxes} unassigned</p>
              <p className="sub">{tracking.suppressedParts} duplicate crops filtered · {tracking.deferredCrops} partial detections deferred · {tracking.equipmentPasses} equipment passes · {tracking.equipmentCacheHits ?? 0} cached equipment results · {tracking.motionCandidates ?? 0} motion-supported candidates</p>
              {tracking.eventIdentityLinks != null && <p className="sub">
                {tracking.eventIdentityLinks} pickup and return pairs linked by appearance · {tracking.sessionLinks ?? 0} other long-gap links · {tracking.ambiguousActorPairs ?? 0} uncertain pairs kept separate.
                These estimates do not confirm member identity or change points.
              </p>}
              {tracking.framesByTargetFps && <p className="sub">Pictures analysed at each target · {[5, 10, 20].map(rate => `${rate} FPS — ${tracking.framesByTargetFps?.[rate] ?? 0}`).join(" · ")}</p>}
              <p className="sub">Time spent in each stage · people {tracking.stageSeconds.primaryPersonDetection ?? 0}s · equipment {tracking.stageSeconds.equipmentDetection ?? 0}s · appearance and colour {tracking.stageSeconds.appearanceAndColor ?? 0}s · tracking {tracking.stageSeconds.association ?? 0}s · final event verification {tracking.stageSeconds.eventVerification ?? 0}s</p>
              {tracking.handoffExamples.length > 0 && <>
                <p className="sub">A new ID appeared where another disappeared. Review these overlaps before inferring an identity change. Showing the first {tracking.handoffExamples.length}.</p>
                {!hasFrameDetails && <p className="sub">Select a time to check the footage. Use “Load frame details” below to see the tracking boxes.</p>}
                {tracking.handoffExamples.map(({ t, previousId, nextId }) => (
                  <button type="button" className="btn ghost sm mono" key={t + "-" + previousId} disabled={!videoMeta}
                    onClick={() => { videoRef.current?.pause(); seekToEvent({ t }); videoRef.current?.scrollIntoView({ block: "center" }); }}>
                    {fmtClock(t)} ({t.toFixed(2)}s) · T{previousId} → T{nextId}
                  </button>
                ))}
              </>}
            </details>
          )}
          <div className="kpis">
            {rackAppearance?.visibleSamples ? (
              <div className="card kpi">
                <div className="micro">Rack Interactions <span>CALIBRATED POSITIONS</span></div>
                <div className="num">{rackAppearance.supportedInteractions}</div>
                <div className="foot">{rackAppearance.changes} held change(s) · {rackAppearance.ambiguousInteractions} unresolved · partial rack coverage</div>
              </div>
            ) : (
              <div className="card kpi"><div className="micro">{output.physicalSlots ? "Slot Transitions" : "Projection Bin Changes"} <span>{output.physicalSlots ? "CONFIRMED FLIPS" : "REVIEW ONLY"}</span></div><div className="num">{output.heldTransitions}</div><div className="foot"><b>{output.rawTransitions}</b> raw slot change(s) · per-slot hold {hold}s · slots {output.diagnostics.minSlots}–{output.diagnostics.maxSlots}/32 occupied</div></div>
            )}
            <div className="card kpi"><div className="micro">Scored Returns <span>+1</span></div><div className="num green">{output.scoredPlus}</div><div className="foot">To whoever re-racks when the return matches a verified pickup.</div></div>
            <div className="card kpi"><div className="micro">Missed Re-racks <span>−1</span></div><div className="num red">{output.scoredMinus}</div><div className="foot">To the taker if the pickup slot is visibly empty when the {grace}s grace expires.</div></div>
            <div className="card kpi"><div className="micro">Needs Your Eyes <span>REVIEW</span></div><div className="num">{output.unconfirmedCount + output.inconclusiveCount + output.pendingCount}</div><div className="foot">Unconfirmed / inconclusive / pending · net <b>{output.netPoints > 0 ? "+" : ""}{output.netPoints} pts</b></div></div>
          </div>

          <div className="grid-2">
            <div style={{ display: "grid", gap: 14 }}>
              <div className="card">
                <div className="card-head"><div><h3>{output.physicalSlots ? "Occupied Slots Over Time" : "Projection Bins Over Time"}</h3><p className="sub">{output.physicalSlots ? "The bold line shows confirmed occupied slots." : "The bold line shows estimated occupancy from projection bins."} Tap the chart to inspect a frame.</p></div></div>
                <div style={{ padding: "2px 18px 8px" }}>
                  {hasFrameDetails ? <Timeline output={output} rackFull={full} onPick={inspectFrame} /> : (
                    <>
                      <button className="btn ghost sm" disabled={processing || frameDetails.isPending || !backendJobActive}
                        onClick={() => { const id = analysisIdRef.current; if (id) frameDetails.mutate(id); }}>
                        {frameDetails.isPending ? detailStage || "Loading frame details…" : "Load frame details"}
                      </button>
                      {frameDetails.isPending && <button className="btn ghost sm" onClick={() => detailDownload.current?.abort()}>Cancel download</button>}
                      {frameDetails.error && frameDetails.error.name !== "AbortError"
                        && <p role="alert">{frameDetails.error.message}</p>}
                    </>
                  )}
                </div>
                <div className="card-head" style={{ borderTop: "1px solid var(--line)" }}>
                  <div><h3>Frame Inspector — manual check</h3><p className="sub">Step through the sampled frames and compare your own count with the model&apos;s</p></div>
                </div>
                <div style={{ padding: "0 18px 16px", display: "grid", gap: 10 }}>
                  {hasFrameDetails && videoMeta && <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <button className="btn ghost sm" disabled={selFrame <= 0} onClick={() => inspectFrame(selFrame - 1)}>← Prev frame</button>
                    <span className="mono">Frame {selFrame + 1} / {output.frames.length} · {sel ? fmtClock(sel.t) : ""}</span>
                    <button className="btn ghost sm" disabled={selFrame >= output.frames.length - 1} onClick={() => inspectFrame(selFrame + 1)}>Next frame →</button>
                    <input type="range" aria-label="Scrub sampled frames" min={0} max={output.frames.length - 1} value={selFrame}
                      onChange={(e) => inspectFrame(Number(e.target.value))} style={{ flex: 1, minWidth: 120 }} />
                  </div>}
                  {hasFrameDetails && sel && videoMeta && (
                    <>
                      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 13 }}>
                        <span>{output.physicalSlots ? "Slots occupied" : "Projection bins occupied"} · <b>{sel.slotsOccupied} / 32</b>{sel.slotPending.some(Boolean) ? ` · change pending at ${output.physicalSlots ? "slot" : "bin"} ${sel.slotPending.findIndex(Boolean) + 1}` : ""}</span>
                        <span>Persistent rack boxes: <b>{sel.rackPersistentCount ?? "warming up"}</b> · rack state confirms a box after 3 samples</span>
                        <span>Model rack count: <b>{sel.rackRaw}</b> (smooth {sel.rackSmooth} · held {sel.rackHeld})</span>
                        <span>Raw detections before clamp: <b>{sel.rackDetected}</b>{sel.rackDetected > full ? " — above rack capacity; inspect slot and carrying evidence" : ""}</span>
                        <span>Counted for the level: <b>{sel.rackCounted}</b>{sel.rackCounted !== sel.rackDetected ? ` — ${sel.rackDetected - sel.rackCounted} not counted (held in a hand / double box)` : ""}</span>
                        <span>Equipment seen: <b>{sel.equipment.length}</b> ({sel.dumbbells.length} dumbbell · {sel.barbellDets.length} barbell)</span>
                        <span>Persons: <b>{sel.persons.length}</b></span>
                        <span>Carrying: <b>{sel.carryingIds.length ? carryingLabels(sel, idMap) : "—"}</b></span>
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
                            <span style={{ color: "var(--muted)", fontSize: 12 }}>{f.carryingIds.length ? `carrying: ${carryingLabels(f, idMap)}` : "no carrying"}{(humanCounts[i] ?? "") !== "" ? ` · you: ${humanCounts[i]}` : ""}</span>
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </div>

              <RackTracks output={output} />
            </div>

            <div style={{ display: "grid", gap: 14 }}>
              {funnel && (
                <div className="card">
                  <div className="card-head"><div><h3>Detection Funnel</h3><p className="sub">A verified return scores when it links to a pickup.</p></div></div>
                  <div style={{ padding: "0 18px 16px", display: "grid", gap: 9 }}>
                    <p className="mono" style={{ fontSize: 12, lineHeight: 1.7 }}>
                      {funnel.d.samples} event-rule samples · {output.physicalSlots ? "Physical slots" : "Projection bins"} {funnel.d.minSlots}–{funnel.d.maxSlots}/32 occupied · {output.rawTransitions} raw change(s), {output.heldTransitions} held · {funnel.d.carryStarts} carry start(s) / {funnel.d.carryStops} stop(s) · {output.events.length} event(s)
                    </p>
                    {rackAppearance?.visibleSamples ? (
                      <p className="mono" style={{ fontSize: 12, lineHeight: 1.7 }}>
                        Calibrated positions · {rackAppearance.visibleSamples} visible samples at {rackAppearance.sampleFps.toFixed(2)} fps · {rackAppearance.changes} held change(s) · {rackAppearance.supportedInteractions} supported · {rackAppearance.ambiguousInteractions} unresolved
                      </p>
                    ) : null}
                    {funnel.reasons.map((r, i) => (
                      <p key={i} style={{ fontSize: 12.5, color: "var(--ink2)", lineHeight: 1.65 }}>{r}</p>
                    ))}
                  </div>
                </div>
              )}

              <div className="card">
                <div className="card-head"><div><h3>Events awaiting review</h3><p className="sub">Tap an event to inspect its frame. Possible TAKE/RETURN cues are for review only: no points and no Event Log entry.</p></div></div>
                <div>
                  {output.events.map((e, i) => {
                    const suggestion = state.members.find(member => member.id === e.suggestedMemberId
                      && member.faceEnrolled && member.trackAcross && member.scoringEnabled);
                    return (
                    <div key={i} style={{ borderTop: "1px solid var(--line)", padding: "11px 18px", display: "grid", gap: 7 }}>
                      <div style={{ display: "flex", gap: 9, alignItems: "center", flexWrap: "wrap" }}>
                        <button className="mono" style={{ background: "none", border: "none", color: "var(--blue)", fontWeight: 700, padding: 0 }} onClick={() => seekToEvent(e)} aria-label={`Jump video to event at ${fmtClock(e.t)}`}>{fmtClock(e.t)}</button>
                        {eventChip(e)}
                        <span style={{ fontSize: 12.5, color: "var(--muted)" }}>
                          {e.referencePockets ? (e.referencePockets === 2 ? "Calibrated rack pair" : "Calibrated rack position")
                            : `${e.slot !== null ? `Slot ${e.slot + 1} · ` : ""}${output.physicalSlots ? "Occupied slots" : "Projection bins"} ${e.from} → ${e.to}`}
                          {e.takeId !== null ? ` · Take #${e.takeId}` : ""}
                          {e.trackId !== null ? ` · ${previewPersonLabel(e, idMap)}` : ""}
                          {suggestion ? ` · Suggested member: ${suggestion.name}` : ""}
                          {e.confirmed && e.trackId === null ? " · Person track needs review" : ""}
                          {e.durationSec !== null ? ` · ${e.durationSec}s out` : ""}
                        </span>
                        <span className={`pts ${e.points > 0 ? "pos" : e.points < 0 ? "neg" : ""}`} style={{ marginLeft: "auto" }}>{e.points > 0 ? "+" : ""}{e.points}</span>
                      </div>
                      <p style={{ fontSize: 12.5, color: "var(--muted)", lineHeight: 1.6 }}>{e.note}</p>
                      {isReviewCue(e) && (
                        <div style={{ display: "grid", gap: 7 }}>
                          <p className="sub">Possible {e.suggestedKind} · unconfirmed · 0 points. This cue is not saved to the Event Log.</p>
                          {hasReviewClip(e) && backendJobActive && analysisIdRef.current ? (
                            <details>
                              <summary style={{ cursor: "pointer" }}>Watch possible {e.suggestedKind} clip</summary>
                              <video controls playsInline preload="none" aria-label={`Possible ${e.suggestedKind} review clip at ${fmtClock(e.t)}`}
                                style={{ width: "100%", maxWidth: 640, marginTop: 8 }} src={analysisClip(analysisIdRef.current, e.clip!)} />
                              <p className="sub">Temporary review clip — available until you leave this page, start another run or delete the server analysis.</p>
                            </details>
                          ) : <p className="sub">{e.clip ? "The server copy was removed. Run the analysis again to reopen this review clip." : "No clip was produced for this cue. Tap its timestamp to inspect the source video."}</p>}
                        </div>
                      )}
                      {hasEventEvidence(e) && backendJobActive && analysisIdRef.current && (
                        <details>
                          <summary style={{ cursor: "pointer" }}>Watch event clip</summary>
                          <video controls playsInline preload="none" aria-label={`Event clip at ${fmtClock(e.t)}`}
                            style={{ width: "100%", maxWidth: 640, marginTop: 8 }} src={analysisClip(analysisIdRef.current, e.clip!)} />
                        </details>
                      )}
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
                    );
                  })}
                  {output.events.length === 0 && <p className="sub" style={{ padding: "14px 18px" }}>No events detected. The Detection Funnel shows the evidence gathered in this run.</p>}
                </div>
              </div>

              <div className="card">
                  <div className="card-head"><div><h3>Event videos</h3><p className="sub">Real source clips appear in the Event Log after analysis</p></div></div>
                <div style={{ padding: "0 18px 18px", display: "grid", gap: 9 }}>
                  <p style={{ fontSize: 12.5, color: "var(--muted)", lineHeight: 1.6 }}>
                    {serverOwnsPersistence ? backgroundSave ? "The server saves the report and event videos in the background. " : "Report loaded from the analysis server. " : savedRunId ? `This run is saved as evaluation run #${savedRunId} (see Previous Runs). ` : reportSaveError ? "The evaluation report could not be saved. " : "Saving this run to the console… "}
                    TAKE evidence shows the carrying start and a second excerpt at re-rack, grace expiry, or the video end while still open. RETURN clips start at the return. If no TAKE was detected, its pickup footage cannot be linked automatically. Available source footage determines each excerpt’s length.
                    Confirmed event proposals save with source clips automatically when analysis finishes. Possible TAKE/RETURN review cues stay in the review list above and are not added to the Event Log. Keep this tab open until saving finishes. Lab output is pending frame verification.
                    A proposed +1 becomes final only after an operator confirms the return.
                    The marked MP4 is prepared on the server using this run’s saved video, detections and event labels.
                  </p>
                  {reportSaveError && <p role="alert">Report save failed: {reportSaveError}{saveLive.variables && <button className="btn ghost sm" disabled={saveLive.isPending} onClick={() => saveLive.mutate(saveLive.variables!)}>Retry report save</button>}</p>}
                  {serverOwnsPersistence && backgroundSave?.error && currentTaskRef.current &&
                    <button className="btn" onClick={() => {
                      const task = currentTaskRef.current;
                      if (task) void retryRackTaskSave(task).catch(error => toast(error instanceof Error ? error.message : "Could not retry saving."));
                    }}>Retry server save</button>}
                  {serverOwnsPersistence && backgroundSave && <p role={backgroundSave.error ? "alert" : "status"}>
                    {backgroundSave.error ? `Server save: ${backgroundSave.error}` : backgroundSave.saving
                      ? `Server is saving events · ${backgroundSave.savedEvents} saved.`
                      : `Server saved ${backgroundSave.savedEvents} event(s)${backgroundSave.runId ? ` and report #${backgroundSave.runId}` : ""}.`}
                  </p>}
                  {processing && <p className="sub">Analysis report is ready; event videos are still being prepared.</p>}
                  {output.frames.some(frame => frame.reused) && <p className="sub">Fast scan reused detections. Run again with Fast scan off to save event evidence.</p>}
                  {eventSaveRef.current?.ids?.map((id, i) => {
                    const event = eventSaveRef.current?.request.events[i];
                    if (!event || !eventSaveRef.current?.uploaded.has(id)) return null;
                    return <figure key={id} style={{ margin: 0 }}>
                      <figcaption>{id} · {event.kind} · {event.trackId == null ? "Unknown person" : previewPersonLabel(event, idMap)} · {event.equipment} · Slot {event.slot != null ? event.slot + 1 : "unknown"}</figcaption>
                      <video controls playsInline preload="none" style={{ width: "100%", maxWidth: 640 }} src={`./clips/${encodeURIComponent(id)}.mp4`} />
                    </figure>;
                  })}
                  {evidenceWarning && <p role="alert">{evidenceWarning}</p>}
                  {eventSaveError && <p role="alert">{eventSaveError}</p>}
                  {!serverOwnsPersistence && <button className="btn green" style={{ justifyContent: "center" }} disabled={processing || equipmentBusy || savableEvents === 0 || pushLive.isPending || pushedLive || output.frames.some(frame => frame.reused)}
                    onClick={() => pushLive.mutate(undefined)}>
                    {clipRecordLabel
                      ? clipRecordLabel
                      : processing ? "Preparing event videos…" : pushedLive
                        ? "Events and videos saved — open Event Log"
                        : eventSaveError ? "Retry saving event videos" : `Save ${savableEvents} event(s) with video`}
                  </button>}
                  {exportJob && !processing && <>
                    {marked?.status === "ready" && <a className="btn" style={{ justifyContent: "center" }} href={markedVideoDownload(exportJob)}>Download marked MP4</a>}
                    <button className="btn" style={{ justifyContent: "center" }} disabled={exporting}
                      onClick={() => prepareMarked.mutate(exportJob)}>
                      {exporting ? "Preparing marked video…" : marked?.status === "ready" ? "Prepare with current overlays" : "Prepare marked video"}
                    </button>
                    {exporting && <p role="status">{marked?.status === "encoding" ? `Encoding marked video · ${marked.percent ?? 0}%` : "Waiting for the export worker…"}</p>}
                    {exporting && <button className="btn ghost" disabled={cancelMarked.isPending || prepareMarked.isPending}
                      onClick={() => cancelMarked.mutate(exportJob)}>Cancel marked export</button>}
                    {marked?.status === "cancelled" && <p role="status">Marked video export cancelled.</p>}
                    {(prepareMarked.error || cancelMarked.error || marked?.error || markedQuery.error) && <p role="alert">
                      {prepareMarked.error?.message ?? cancelMarked.error?.message ?? marked?.error ?? markedQuery.error?.message}
                    </p>}
                  </>}
                  <button className="btn ghost" style={{ justifyContent: "center" }} onClick={downloadResults}>
                    {hasFrameDetails ? "Download Results + Frame Counts CSV" : "Download Event Report CSV"}
                  </button>
                  {backendJobActive && !serverOwnsPersistence && (
                    <button className="btn ghost" style={{ justifyContent: "center" }} disabled={pushLive.isPending || processing}
                      onClick={() => void dismissBackendJob().then(() => toast("Server analysis deleted."))}>
                      Delete server analysis (stop backend requests)
                    </button>
                  )}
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
