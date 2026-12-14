import type { Det, LabZones, PipelineOutput } from "./pipeline";
import type { EquipmentZone } from "./equipmentZones";
import type { SlotBox } from "./physicalSlots";

const path = "/api/video-analysis";
const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
const BOOTSTRAP_CHUNK_BYTES = 512 * 1024;
const UPLOAD_REQUEST_TIMEOUT_MS = 180_000;
/** Matches `MAX_BYTES` in backend/video_pipeline_api.py and console upload limits. */
export const MAX_ANALYSIS_SOURCE_BYTES = 1024 ** 3;
export interface AnalysisConfig {
  sampleFps: number;
  allFrames?: boolean;
  graceSeconds?: number;
  holdSeconds?: number;
  rackFull?: number;
  confidence?: number;
  skipUnchanged?: boolean;
  personDetail?: boolean;
  equipmentOnly?: boolean;
  equipmentZones?: EquipmentZone[];
  zones?: LabZones;
  slotBoxes?: SlotBox[];
  emptyReferences?: Array<number[] | null>;
}
export interface Progress<T> {
  frame: T;
  done: number;
  total: number;
  skipped: number;
  elapsedSeconds: number;
  sourceFrames?: boolean;
  estimatedTotal?: boolean;
  framesComplete?: boolean;
  preview?: { done: number; frame: T };
}
interface AnalysisStatus<T> {
  status: "created" | "uploading" | "running" | "stopping" | "done" | "failed" | "cancelled";
  progress?: Progress<T>;
  error?: string;
  liveEvents?: PipelineOutput["events"];
  liveLog?: string[];
  receivedBytes?: number;
  totalBytes?: number | null;
  receivedRanges?: Array<[number, number]>;
  reportReady?: boolean;
  backgroundEvents?: boolean;
  evidence?: { clips: Array<string | null>; errors: number[]; elapsedSeconds: number };
  backgroundSave?: BackgroundSave;
  previewFrames?: Array<{ done: number; frame: T }>;
}
export interface BackgroundSave { saving: boolean; runId: number | null; savedEvents: number; error: string | null }
export interface UploadProgress {
  uploadedBytes: number;
  totalBytes: number;
  chunk: number;
  totalChunks: number;
  elapsedSeconds: number;
}
export type EquipmentSample = { t: number; plates: Det[]; zoneCounts?: { counts: Record<string, number>; unassigned: number } };

export interface ActiveAnalysis {
  id: string;
  status: "uploading" | "running" | "stopping";
  equipmentOnly: boolean;
  receivedBytes: number;
  totalBytes: number | null;
  done: number;
  total: number;
}

async function checked(response: Response) {
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const detail = typeof data?.detail === "string" ? data.detail : data?.error;
    if (response.status === 409) {
      throw new Error(detail ?? "A video job is active. Check its progress or stop it in Evaluation.");
    }
    if (response.status === 429) {
      throw new Error(detail ?? "Too many analysis requests. Delete the previous server job, wait a few seconds, then try again.");
    }
    throw new Error(detail ?? `Python analysis returned HTTP ${response.status}.`);
  }
  return response;
}

export async function analysisHealth(signal?: AbortSignal) {
  await checked(await fetch(`${path}/health`, { signal, cache: "no-store" }));
}

export async function cam04Calibration(signal?: AbortSignal): Promise<unknown> {
  return (await checked(await fetch(`${path}/calibration/cam04`, { signal, cache: 'no-store' }))).json();
}

export async function activeAnalysis(signal: AbortSignal): Promise<ActiveAnalysis | null> {
  const response = await checked(await fetch(`${path}/active-job`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]), cache: "no-store",
  }));
  return (await response.json()).job;
}

export async function stopActiveAnalysis(id: string): Promise<boolean> {
  const response = await checked(await fetch(`${path}/active-job/${encodeURIComponent(id)}`, {
    method: "DELETE", signal: AbortSignal.timeout(15_000),
  }));
  const { stopped } = await response.json();
  if (stopped) forgetAnalysisJobId(id);
  return stopped;
}

const ACTIVE_JOB_STORAGE_KEY = "all-rack-video-analysis-job";

export function isRememberedAnalysis(id: string) {
  return rememberedAnalysis() === id;
}

export function rememberedAnalysis() {
  try {
    const id = sessionStorage.getItem(ACTIVE_JOB_STORAGE_KEY);
    return id && /^[a-f0-9]{32}$/.test(id) ? id : null;
  } catch { return null; }
}

export function rememberAnalysisJobId(id: string | null) {
  try {
    if (id) sessionStorage.setItem(ACTIVE_JOB_STORAGE_KEY, id);
    else sessionStorage.removeItem(ACTIVE_JOB_STORAGE_KEY);
  } catch { /* private mode */ }
}

function forgetAnalysisJobId(id: string) {
  if (isRememberedAnalysis(id)) rememberAnalysisJobId(null);
}

export async function releaseAnalysis(id: string) {
  const response = await fetch(`${path}/jobs/${id}`, { method: "DELETE", signal: AbortSignal.timeout(5000) }).catch(() => null);
  // A delayed cleanup must not erase the ID of a newer run.
  if (response?.ok || response?.status === 404) forgetAnalysisJobId(id);
}

export function analysisClip(id: string, name: string) {
  return `${path}/jobs/${id}/clips/${encodeURIComponent(name)}`;
}

/** Pixels and progress row are produced from the same decoded sample. */
export async function analysisPreview(id: string, done: number, signal: AbortSignal) {
  const response = await fetch(`${path}/jobs/${id}/preview/${done}`, {
    signal, cache: "no-store",
  });
  // This sample may have aged out of the server's bounded preview buffer.
  // Analysis is still healthy; wait for the next progress sample.
  if (response.status === 409) return null;
  return checked(response);
}

type BackendResult = PipelineOutput & { width: number; height: number; duration: number; elapsedSeconds: number; skipped: number };

export class AnalysisConnectionError extends Error {
  constructor(readonly jobId: string, stage: string) {
    super(`Could not reach the server while ${stage}. Resume analysis to reconnect to this job.`);
  }
}

const TRANSIENT_READ_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

function pause(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    function stop() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", stop, { once: true });
  });
}

async function jobRead<T>(url: string, id: string, stage: string, signal: AbortSignal, timeoutMs: number | undefined,
  onStage: ((message: string) => void) | undefined,
  decode: (response: Response, onActivity: () => void) => Promise<T>, idleMs?: number): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt++) {
    signal.throwIfAborted();
    const timeout = timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs);
    const idle = new AbortController();
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const onActivity = () => {
      clearTimeout(idleTimer);
      if (idleMs !== undefined) idleTimer = setTimeout(() => idle.abort(), idleMs);
    };
    onActivity();
    try {
      const signals = timeout ? [signal, idle.signal, timeout] : [signal, idle.signal];
      const response = await fetch(url, { signal: AbortSignal.any(signals), cache: "no-store" });
      if (!TRANSIENT_READ_STATUSES.has(response.status)) return await decode(await checked(response), onActivity);
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      signal.throwIfAborted();
      if (!timeout?.aborted && !idle.signal.aborted && !(error instanceof TypeError) && !(error instanceof SyntaxError)
        && !(error instanceof DOMException && ["NetworkError", "TimeoutError", "AbortError"].includes(error.name))) {
        throw error;
      }
    } finally { clearTimeout(idleTimer); }
    if (attempt < 2) {
      onStage?.(`Connection interrupted while ${stage}. Reconnecting…`);
      await pause(800 * (attempt + 1), signal);
    }
  }
  throw new AnalysisConnectionError(id, stage);
}

async function readResult<T>(response: Response, onActivity: () => void,
  onStage: ((message: string) => void) | undefined): Promise<T> {
  if (!response.body) return response.json();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  let lastUpdate = -Infinity;
  onActivity();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      onActivity();
      chunks.push(value);
      received += value.byteLength;
      const now = performance.now();
      if (now - lastUpdate >= 500) {
        onStage?.(`Downloading the analysis report · ${(received / 1024 ** 2).toFixed(1)} MiB received`);
        lastUpdate = now;
      }
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(await new Blob(chunks).text()) as T;
}

export function analysisResult<T>(id: string, signal: AbortSignal, summary: boolean,
  onStage?: (message: string) => void) {
  return jobRead<T>(`${path}/jobs/${encodeURIComponent(id)}/result${summary ? "?view=summary" : ""}`,
    id, "downloading analysis results", signal, undefined, onStage,
    (response, onActivity) => readResult<T>(response, onActivity, onStage), 20_000);
}

function formatGiB(bytes: number) {
  return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
}

export async function analyzeUpload<T extends { frames: unknown[] } = BackendResult>(file: File,
  config: AnalysisConfig, signal: AbortSignal,
  onProgress: (progress: Progress<T["frames"][number]>, jobId: string) => void | Promise<void>,
  options?: { retainJob?: boolean; resumeJobId?: string; onUploadProgress?: (progress: UploadProgress) => void;
    onStage?: (message: string) => void;
    onLiveUpdate?: (update: { events: PipelineOutput["events"]; log: string[] }) => void;
    onReport?: (report: T) => void;
    summaryFirst?: boolean;
    background?: { runKey: string; videoName: string };
    /** Wait until the complete source is uploaded before starting inference. */
    uploadFirst?: boolean;
    onJob?: (job: { id: string; backgroundEvents: boolean }) => void;
    onBackgroundSave?: (save: BackgroundSave) => void;
    onPreviewFrames?: (frames: Array<{ done: number; frame: T["frames"][number] }>) => void }) {
  const retainJob = options?.retainJob ?? false;
  if (file.size === 0) throw new Error("This video file is empty. Choose a playable video and run again.");
  if (file.size > MAX_ANALYSIS_SOURCE_BYTES) {
    throw new Error(
      `This video is ${formatGiB(file.size)}. Analysis uploads are limited to ${formatGiB(MAX_ANALYSIS_SOURCE_BYTES)}. `
        + "Use a shorter clip or a more compressed export, then try again.");
  }
  signal.throwIfAborted();
  let id = options?.resumeJobId;
  let streamSource = false;
  let parallelUpload = false;
  let backgroundEvents = false;
  if (!id) {
    const createJob = (withMetadata: boolean) => fetch(`${path}/jobs`, {
      method: "POST", body: JSON.stringify({ ...config,
        ...(withMetadata && options?.background ? { background: options.background } : {}),
        ...(withMetadata && options?.uploadFirst ? { uploadFirst: true } : {}) }),
      headers: { "Content-Type": "application/json" }, signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    });
    let response = await createJob(!!options?.background || !!options?.uploadFirst);
    // Older Python services reject unknown job fields. A 422 is a validation
    // failure before job creation, so retry without optional metadata.
    if ((options?.background || options?.uploadFirst) && response.status === 422) {
      await response.body?.cancel().catch(() => undefined);
      response = await createJob(false);
    }
    const created = await checked(response);
    const newJob = await created.json();
    id = newJob.id;
    parallelUpload = !!options?.uploadFirst && newJob.streamSource === true && newJob.deferredInference === true;
    streamSource = newJob.streamSource === true && (!options?.uploadFirst || parallelUpload);
    backgroundEvents = newJob.backgroundEvents === true;
  }
  if (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)) throw new Error("Invalid analysis job ID.");
  options?.onJob?.({ id, backgroundEvents });
  rememberAnalysisJobId(id);
  let completed = false;
  let keepForReconnect = false;
  let uploadFinished = !!options?.resumeJobId;
  try {
    const job = `${path}/jobs/${id}`;
    const work = new AbortController();
    const workSignal = AbortSignal.any([signal, work.signal]);
    const readStatus = (after?: number) => jobRead<AnalysisStatus<T["frames"][number]>>(
      after === undefined ? job : `${job}?after=${after}`, id, "checking analysis progress", workSignal,
      45_000, options?.onStage, response => response.json());
    let uploadComplete = !!options?.resumeJobId;
    let earlyReport: T | undefined;
    let reportRequest: Promise<void> | undefined;
    let finalEvidence: AnalysisStatus<T["frames"][number]>["evidence"];
    const upload = async () => {
      if (options?.resumeJobId) return;
      // Streaming jobs send head and tail first for MP4 metadata. Older
      // upload-first servers receive ordered ranges through the source route.
      const headEnd = streamSource ? Math.min(BOOTSTRAP_CHUNK_BYTES, Math.ceil(file.size / 4)) : 0;
      const tailStart = Math.max(headEnd, file.size - headEnd);
      const ranges: Array<[number, number]> = [];
      if (headEnd) ranges.push([0, headEnd]);
      if (tailStart < file.size) ranges.push([tailStart, file.size]);
      for (let offset = headEnd; offset < tailStart; offset += UPLOAD_CHUNK_BYTES) {
        ranges.push([offset, Math.min(offset + UPLOAD_CHUNK_BYTES, tailStart)]);
      }
      const uploadStarted = performance.now();
      let uploadedBytes = 0;
      let chunk = 1;
      let completedChunks = 0;
      const totalChunks = ranges.length;
      const reportUpload = () => options?.onUploadProgress?.({ uploadedBytes, totalBytes: file.size,
        chunk, totalChunks, elapsedSeconds: (performance.now() - uploadStarted) / 1000 });
      reportUpload();
      const heartbeat = setInterval(reportUpload, 1000);
      try {
        const sendRange = async (index: number) => {
          const [offset, end] = ranges[index]!;
          workSignal.throwIfAborted();
          if (!parallelUpload) chunk = index + 1;
          reportUpload();
          const timeout = AbortSignal.timeout(UPLOAD_REQUEST_TIMEOUT_MS);
          try {
            await checked(await fetch(`${job}/${streamSource ? "stream-source" : "source"}`, {
              method: "PUT", body: file.slice(offset, end), signal: AbortSignal.any([workSignal, timeout]),
              headers: { "Content-Range": `bytes ${offset}-${end - 1}/${file.size}` },
            }));
          } catch (error) {
            workSignal.throwIfAborted();
            // A running job no longer proves that the upload finished.
            const current = await readStatus().catch(statusError => {
              if (statusError instanceof AnalysisConnectionError) throw statusError;
              return null;
            });
            workSignal.throwIfAborted();
            const acknowledged = streamSource
              ? current?.totalBytes === file.size && current.receivedRanges?.some(([start, stop]) => start <= offset && stop >= end)
              : end === file.size && (current?.status === "running" || current?.status === "done");
            if (!acknowledged) {
              if (current?.status === "failed") throw new Error(current.error || "Python analysis failed.");
              const reason = timeout.aborted ? "This chunk timed out after 3 minutes."
                : error instanceof Error ? error.message : "The connection was interrupted.";
              throw new Error(`Video upload stopped after ${(uploadedBytes / 1024 ** 2).toFixed(1)} of ${(file.size / 1024 ** 2).toFixed(1)} MiB received. ${reason} Check your connection, then press Run to upload again from the beginning.`);
            }
          }
          uploadedBytes += end - offset;
          completedChunks++;
          if (parallelUpload) chunk = completedChunks;
          reportUpload();
        };
        if (parallelUpload) {
          const bootstrapCount = Math.min(2, ranges.length);
          for (let index = 0; index < bootstrapCount; index++) await sendRange(index);
          let next = bootstrapCount;
          const worker = async () => {
            while (next < ranges.length) {
              const index = next++;
              await sendRange(index);
            }
          };
          await Promise.all(Array.from({ length: Math.min(3, ranges.length - bootstrapCount) }, () => worker()));
        } else {
          for (let index = 0; index < ranges.length; index++) await sendRange(index);
        }
      } finally {
        clearInterval(heartbeat);
      }
      uploadComplete = true;
      uploadFinished = true;
    };
    const poll = async () => {
      let seen = 0;
      let previewCursor = 0;
      while (true) {
        workSignal.throwIfAborted();
        const data = await readStatus(config.allFrames && options?.onPreviewFrames ? previewCursor : undefined);
        if (!backgroundEvents && data.backgroundEvents === true) {
          backgroundEvents = true;
          options?.onJob?.({ id, backgroundEvents });
        }
        if (data.previewFrames?.length) {
          const newFrames = data.previewFrames.filter(item => item.done > previewCursor);
          for (const item of newFrames) previewCursor = Math.max(previewCursor, item.done);
          if (newFrames.length) options?.onPreviewFrames?.(newFrames);
        }
        if (data.backgroundSave) options?.onBackgroundSave?.(data.backgroundSave);
        if (data.liveEvents || data.liveLog) {
          options?.onLiveUpdate?.({ events: data.liveEvents ?? [], log: data.liveLog ?? [] });
        }
        if (data.progress && data.progress.done > seen) {
          seen = data.progress.done;
          // Never block polling on browser video seeks — a slow WebM seek must not freeze progress.
          void Promise.resolve(onProgress(data.progress, id)).catch(() => undefined);
        }
        if ((data.status === "running" || data.status === "failed") && data.reportReady && options?.onReport && !reportRequest) {
          reportRequest = (async () => {
            try {
              const response = await checked(await fetch(`${job}/report${options.summaryFirst ? "?view=summary" : ""}`, {
                signal: AbortSignal.any([workSignal, AbortSignal.timeout(30_000)]), cache: "no-store",
              }));
              const report = await response.json() as T;
              workSignal.throwIfAborted();
              earlyReport = report;
              options.onReport?.(report);
            } catch {
              // The final result remains authoritative if this optional read fails.
            }
          })();
        }
        if (data.status === "done") { finalEvidence = data.evidence; break; }
        if (data.status === "failed" && reportRequest) await reportRequest;
        if (options?.resumeJobId && (data.status === "created"
          || (data.totalBytes != null && data.receivedBytes != null && data.receivedBytes < data.totalBytes)
          || (data.status === "uploading" && data.totalBytes == null))) {
          throw new Error("The upload was incomplete. Run analysis again to upload a new copy.");
        }
        if (data.status === "stopping" || data.status === "cancelled") throw new Error("The server job was stopped.");
        if (!["created", "uploading", "running"].includes(data.status)) throw new Error(data.error || "Analysis stopped.");
        if (data.progress && (data.progress.framesComplete || (!data.progress.sourceFrames && data.progress.done >= data.progress.total))) {
          options?.onStage?.("Frames analyzed. Python is preparing the results and event videos…");
        }
        await pause(500, workSignal);
      }
    };
    try {
      await Promise.all([upload(), poll()]);
    } catch (error) {
      work.abort(error);
      // A partially uploaded job cannot be resumed without the original uploader.
      if (!uploadComplete && error instanceof AnalysisConnectionError) {
        throw new Error("Connection lost during upload. Run analysis again to upload a new copy.");
      }
      throw error;
    }
    options?.onStage?.("Analysis complete. Downloading the results…");
    if (reportRequest) await reportRequest;
    const report = earlyReport as (T & { events?: Array<Record<string, unknown>> }) | undefined;
    const manifest = finalEvidence;
    const result = report && Array.isArray(report.events) && manifest && Array.isArray(manifest.clips)
      && Array.isArray(manifest.errors) && Number.isFinite(manifest.elapsedSeconds)
      && manifest.clips.length === report.events.length
      ? { ...report, events: report.events.map((event, index) => ({ ...event,
          ...(manifest.clips[index] ? { clip: manifest.clips[index] } : {}) })),
          evidenceErrors: manifest.errors, elapsedSeconds: manifest.elapsedSeconds } as T
      : await analysisResult<T>(id, signal, options?.summaryFirst === true, options?.onStage);
    completed = true;
    if (!retainJob) {
      await releaseAnalysis(id);
      return { id: null, result, backgroundEvents };
    }
    return { id, result, backgroundEvents };
  } catch (error) {
    keepForReconnect = retainJob && error instanceof AnalysisConnectionError && !signal.aborted;
    throw error;
  } finally {
    if (!completed && backgroundEvents && (signal.aborted || !uploadFinished)) void stopActiveAnalysis(id);
    else if (!completed && !keepForReconnect && !backgroundEvents) void releaseAnalysis(id);
  }
}


