import type { Det, LabZones, PipelineOutput } from "./pipeline";
import type { EquipmentZone } from "./equipmentZones";
import type { SlotBox } from "./physicalSlots";

const path = "/api/video-analysis";
const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
const UPLOAD_REQUEST_TIMEOUT_MS = 180_000;
/** Matches `MAX_BYTES` in backend/video_pipeline_api.py and console upload limits. */
export const MAX_ANALYSIS_SOURCE_BYTES = 1024 ** 3;
export interface AnalysisConfig {
  sampleFps: number;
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
interface Progress<T> {
  frame: T;
  done: number;
  total: number;
  skipped: number;
  elapsedSeconds: number;
}
interface AnalysisStatus<T> {
  status: "created" | "uploading" | "running" | "stopping" | "done" | "failed" | "cancelled";
  progress?: Progress<T>;
  error?: string;
}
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
  try { return sessionStorage.getItem(ACTIVE_JOB_STORAGE_KEY) === id; }
  catch { return false; }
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

async function jobRead<T>(url: string, id: string, stage: string, signal: AbortSignal, timeoutMs: number,
  onStage: ((message: string) => void) | undefined, decode: (response: Response) => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt++) {
    signal.throwIfAborted();
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      const response = await fetch(url, { signal: AbortSignal.any([signal, timeout]), cache: "no-store" });
      if (!TRANSIENT_READ_STATUSES.has(response.status)) return await decode(await checked(response));
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      signal.throwIfAborted();
      if (!timeout.aborted && !(error instanceof TypeError) && !(error instanceof SyntaxError)
        && !(error instanceof DOMException && ["NetworkError", "TimeoutError", "AbortError"].includes(error.name))) {
        throw error;
      }
    }
    if (attempt < 2) {
      onStage?.(`Connection interrupted while ${stage}. Reconnecting…`);
      await pause(800 * (attempt + 1), signal);
    }
  }
  throw new AnalysisConnectionError(id, stage);
}

function formatGiB(bytes: number) {
  return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
}

export async function analyzeUpload<T extends { frames: unknown[] } = BackendResult>(file: File,
  config: AnalysisConfig, signal: AbortSignal,
  onProgress: (progress: Progress<T["frames"][number]>, jobId: string) => void | Promise<void>,
  options?: { retainJob?: boolean; resumeJobId?: string; onUploadProgress?: (progress: UploadProgress) => void;
    onStage?: (message: string) => void }) {
  const retainJob = options?.retainJob ?? false;
  if (file.size === 0) throw new Error("This video file is empty. Choose a playable video and run again.");
  if (file.size > MAX_ANALYSIS_SOURCE_BYTES) {
    throw new Error(
      `This video is ${formatGiB(file.size)}. Analysis uploads are limited to ${formatGiB(MAX_ANALYSIS_SOURCE_BYTES)}. `
        + "Use a shorter clip or a more compressed export, then try again.");
  }
  signal.throwIfAborted();
  let id = options?.resumeJobId;
  if (!id) {
    const created = await checked(await fetch(`${path}/jobs`, {
      method: "POST", body: JSON.stringify(config), headers: { "Content-Type": "application/json" },
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    }));
    ({ id } = await created.json());
  }
  if (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)) throw new Error("Invalid analysis job ID.");
  rememberAnalysisJobId(id);
  let completed = false;
  let keepForReconnect = false;
  try {
    const job = `${path}/jobs/${id}`;
    const readStatus = () => jobRead<AnalysisStatus<T["frames"][number]>>(job, id, "checking analysis progress", signal,
      45_000, options?.onStage, response => response.json());
    if (!options?.resumeJobId) {
      // Show server-acknowledged bytes. Never retry a chunk whose response was
      // lost: the server may already have appended it or started processing.
      const uploadStarted = performance.now();
      let uploadedBytes = 0;
      let chunk = 1;
      const totalChunks = Math.ceil(file.size / UPLOAD_CHUNK_BYTES);
      const reportUpload = () => options?.onUploadProgress?.({ uploadedBytes, totalBytes: file.size,
        chunk, totalChunks, elapsedSeconds: (performance.now() - uploadStarted) / 1000 });
      reportUpload();
      const heartbeat = setInterval(reportUpload, 1000);
      try {
        for (let offset = 0; offset < file.size; offset += UPLOAD_CHUNK_BYTES) {
          signal.throwIfAborted();
          const end = Math.min(offset + UPLOAD_CHUNK_BYTES, file.size);
          chunk = Math.floor(offset / UPLOAD_CHUNK_BYTES) + 1;
          reportUpload();
          const timeout = AbortSignal.timeout(UPLOAD_REQUEST_TIMEOUT_MS);
          try {
            await checked(await fetch(`${job}/source`, {
              method: "PUT", body: file.slice(offset, end), signal: AbortSignal.any([signal, timeout]),
              headers: { "Content-Range": `bytes ${offset}-${end - 1}/${file.size}` },
            }));
          } catch (error) {
            signal.throwIfAborted();
            // The last chunk may be committed even when its response was lost.
            const current = end === file.size ? await readStatus().catch(statusError => {
              if (statusError instanceof AnalysisConnectionError) throw statusError;
              return null;
            }) : null;
            signal.throwIfAborted();
            if (current?.status !== "running" && current?.status !== "done") {
              if (current?.status === "failed") throw new Error(current.error || "Python analysis failed.");
              const reason = timeout.aborted ? "This chunk timed out after 3 minutes."
                : error instanceof Error ? error.message : "The connection was interrupted.";
              throw new Error(`Video upload stopped after ${(uploadedBytes / 1024 ** 2).toFixed(1)} of ${(file.size / 1024 ** 2).toFixed(1)} MiB received. ${reason} Check your connection, then press Run to upload again from the beginning.`);
            }
          }
          uploadedBytes = end;
          reportUpload();
        }
      } finally {
        clearInterval(heartbeat);
      }
    }
    let seen = 0;
    while (true) {
      signal.throwIfAborted();
      const data = await readStatus();
      if (data.progress && data.progress.done > seen) {
        seen = data.progress.done;
        // Never block polling on browser video seeks — a slow WebM seek must not freeze progress.
        void Promise.resolve(onProgress(data.progress, id)).catch(() => undefined);
      }
      if (data.status === "done") break;
      if (data.status === "created" || data.status === "uploading") {
        throw new Error("The final upload was incomplete. Run analysis again to upload a new copy.");
      }
      if (data.status === "stopping" || data.status === "cancelled") throw new Error("The server job was stopped.");
      if (data.status !== "running") throw new Error(data.error || "Analysis stopped.");
      if (data.progress && data.progress.done >= data.progress.total) {
        options?.onStage?.("Frames analyzed. Python is preparing the results and event videos…");
      }
      await pause(500, signal);
    }
    options?.onStage?.("Analysis complete. Downloading the results…");
    const result = await jobRead<T>(`${job}/result`, id, "downloading analysis results", signal, 300_000,
      options?.onStage, response => response.json());
    completed = true;
    if (!retainJob) {
      await releaseAnalysis(id);
      return { id: null, result };
    }
    return { id, result };
  } catch (error) {
    keepForReconnect = retainJob && error instanceof AnalysisConnectionError && !signal.aborted;
    throw error;
  } finally {
    if (!completed && !keepForReconnect) void releaseAnalysis(id);
  }
}


