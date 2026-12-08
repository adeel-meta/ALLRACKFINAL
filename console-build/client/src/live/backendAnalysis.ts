import type { Det, LabZones, PipelineOutput } from "./pipeline";
import type { EquipmentZone } from "./equipmentZones";
import type { SlotBox } from "./physicalSlots";

const path = "/api/video-analysis";
const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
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
export type EquipmentSample = { t: number; plates: Det[]; zoneCounts?: { counts: Record<string, number>; unassigned: number } };

async function checked(response: Response) {
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const detail = typeof data?.detail === "string" ? data.detail : data?.error;
    if (response.status === 409) {
      throw new Error(detail ?? "Another video analysis is still active. Delete the server job or wait for it to finish.");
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

const ACTIVE_JOB_STORAGE_KEY = "all-rack-video-analysis-job";

export function rememberAnalysisJobId(id: string | null) {
  try {
    if (id) sessionStorage.setItem(ACTIVE_JOB_STORAGE_KEY, id);
    else sessionStorage.removeItem(ACTIVE_JOB_STORAGE_KEY);
  } catch { /* private mode */ }
}

/** Clears server-side uploads/analysis left after a hard refresh or crashed tab. */
export async function releaseActiveAnalysisJobs() {
  try {
    const stored = sessionStorage.getItem(ACTIVE_JOB_STORAGE_KEY);
    if (stored) await releaseAnalysis(stored);
  } catch { /* ignore */ }
  await fetch(`${path}/active-jobs`, { method: "DELETE", signal: AbortSignal.timeout(10000) }).catch(() => null);
  rememberAnalysisJobId(null);
}

export async function releaseAnalysis(id: string) {
  await fetch(`${path}/jobs/${id}`, { method: "DELETE", signal: AbortSignal.timeout(5000) }).catch(() => null);
  rememberAnalysisJobId(null);
}

export function analysisClip(id: string, name: string) {
  return `${path}/jobs/${id}/clips/${encodeURIComponent(name)}`;
}

/** Pixels and progress row are produced from the same decoded sample. */
export async function analysisPreview(id: string, done: number, signal: AbortSignal) {
  return checked(await fetch(`${path}/jobs/${id}/preview/${done}`, {
    signal, cache: "no-store",
  }));
}

type BackendResult = PipelineOutput & { width: number; height: number; duration: number; elapsedSeconds: number; skipped: number };

function formatGiB(bytes: number) {
  return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
}

export async function analyzeUpload<T extends { frames: unknown[] } = BackendResult>(file: File,
  config: AnalysisConfig, signal: AbortSignal,
  onProgress: (progress: Progress<T["frames"][number]>, jobId: string) => void | Promise<void>,
  options?: { retainJob?: boolean }) {
  const retainJob = options?.retainJob ?? false;
  if (file.size > MAX_ANALYSIS_SOURCE_BYTES) {
    throw new Error(
      `This video is ${formatGiB(file.size)}. Analysis uploads are limited to ${formatGiB(MAX_ANALYSIS_SOURCE_BYTES)}. `
        + "Use a shorter clip or a more compressed export, then try again.");
  }
  async function createJob() {
    const response = await fetch(`${path}/jobs`, {
      method: "POST", body: JSON.stringify(config), headers: { "Content-Type": "application/json" }, signal,
    });
    if (response.status === 409) {
      await releaseActiveAnalysisJobs();
      await new Promise((resolve) => setTimeout(resolve, 350));
      return checked(await fetch(`${path}/jobs`, {
        method: "POST", body: JSON.stringify(config), headers: { "Content-Type": "application/json" }, signal,
      }));
    }
    return checked(response);
  }
  const created = await createJob();
  const { id } = await created.json();
  if (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)) throw new Error("Invalid analysis job ID.");
  rememberAnalysisJobId(id);
  let completed = false;
  try {
    const job = `${path}/jobs/${id}`;
    // Every chunk belongs to the same job. Keeping requests small avoids
    // browser/proxy request-body limits without creating extra analyses.
    for (let offset = 0; offset < file.size; offset += UPLOAD_CHUNK_BYTES) {
      const end = Math.min(offset + UPLOAD_CHUNK_BYTES, file.size);
      await checked(await fetch(`${job}/source`, {
        method: "PUT", body: file.slice(offset, end), signal,
        headers: { "Content-Range": `bytes ${offset}-${end - 1}/${file.size}` },
      }));
    }
    let seen = 0;
    while (true) {
      signal.throwIfAborted();
      const response = await checked(await fetch(job, { signal, cache: "no-store" }));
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
    const response = await checked(await fetch(`${job}/result`, { signal, cache: "no-store" }));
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


