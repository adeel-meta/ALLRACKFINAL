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
export interface UploadProgress {
  uploadedBytes: number;
  totalBytes: number;
  chunk: number;
  totalChunks: number;
  elapsedSeconds: number;
}
export type EquipmentSample = { t: number; plates: Det[]; zoneCounts?: { counts: Record<string, number>; unassigned: number } };

async function checked(response: Response) {
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const detail = typeof data?.detail === "string" ? data.detail : data?.error;
    if (response.status === 409) {
      throw new Error(`${detail ?? "Another video analysis is still active."} Wait for it to finish, or delete it from the tab that started it. An interrupted upload in this tab can be cleared by reloading.`);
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

const ACTIVE_JOB_STORAGE_KEY = "all-rack-video-analysis-job";

export function rememberAnalysisJobId(id: string | null) {
  try {
    if (id) sessionStorage.setItem(ACTIVE_JOB_STORAGE_KEY, id);
    else sessionStorage.removeItem(ACTIVE_JOB_STORAGE_KEY);
  } catch { /* private mode */ }
}

/** Clean up only the job owned by this tab after an interrupted run. */
export async function releaseActiveAnalysisJobs() {
  try {
    const stored = sessionStorage.getItem(ACTIVE_JOB_STORAGE_KEY);
    if (stored) await releaseAnalysis(stored);
  } catch { /* ignore */ }
}

export async function releaseAnalysis(id: string) {
  const response = await fetch(`${path}/jobs/${id}`, { method: "DELETE", signal: AbortSignal.timeout(5000) }).catch(() => null);
  // A delayed cleanup must not erase the ID of a newer run.
  if (response?.ok || response?.status === 404) {
    try {
      if (sessionStorage.getItem(ACTIVE_JOB_STORAGE_KEY) === id) rememberAnalysisJobId(null);
    } catch { /* storage unavailable */ }
  }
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

function formatGiB(bytes: number) {
  return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
}

export async function analyzeUpload<T extends { frames: unknown[] } = BackendResult>(file: File,
  config: AnalysisConfig, signal: AbortSignal,
  onProgress: (progress: Progress<T["frames"][number]>, jobId: string) => void | Promise<void>,
  options?: { retainJob?: boolean; onUploadProgress?: (progress: UploadProgress) => void }) {
  const retainJob = options?.retainJob ?? false;
  if (file.size === 0) throw new Error("This video file is empty. Choose a playable video and run again.");
  if (file.size > MAX_ANALYSIS_SOURCE_BYTES) {
    throw new Error(
      `This video is ${formatGiB(file.size)}. Analysis uploads are limited to ${formatGiB(MAX_ANALYSIS_SOURCE_BYTES)}. `
        + "Use a shorter clip or a more compressed export, then try again.");
  }
  signal.throwIfAborted();
  const created = await checked(await fetch(`${path}/jobs`, {
    method: "POST", body: JSON.stringify(config), headers: { "Content-Type": "application/json" },
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
  }));
  const { id } = await created.json();
  if (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)) throw new Error("Invalid analysis job ID.");
  rememberAnalysisJobId(id);
  let completed = false;
  try {
    const job = `${path}/jobs/${id}`;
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
          const reason = timeout.aborted ? "This chunk timed out after 3 minutes."
            : error instanceof Error ? error.message : "The connection was interrupted.";
          throw new Error(`Video upload stopped after ${(uploadedBytes / 1024 ** 2).toFixed(1)} of ${(file.size / 1024 ** 2).toFixed(1)} MiB received. ${reason} Check your connection, then press Run to upload again from the beginning.`);
        }
        uploadedBytes = end;
        reportUpload();
      }
    } finally {
      clearInterval(heartbeat);
    }
    let seen = 0;
    while (true) {
      signal.throwIfAborted();
      const response = await checked(await fetch(job, { signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]), cache: "no-store" }));
      const data = await response.json();
      if (data.progress?.done > seen) {
        seen = data.progress.done;
        // Never block polling on browser video seeks — a slow WebM seek must not freeze progress.
        void Promise.resolve(onProgress(data.progress, id)).catch(() => undefined);
      }
      if (data.status === "done") break;
      if (data.status !== "running") throw new Error(data.error || "Analysis stopped.");
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    const response = await checked(await fetch(`${job}/result`, { signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]), cache: "no-store" }));
    const result = await response.json() as T;
    completed = true;
    if (!retainJob) {
      await releaseAnalysis(id);
      return { id: null, result };
    }
    return { id, result };
  } finally {
    if (!completed) void releaseAnalysis(id);
  }
}


