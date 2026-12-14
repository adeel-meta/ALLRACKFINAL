import { authenticatedFetch } from "@hatch/space-sdk/client";
import { analyzeUpload, retryAnalysisSave, type AnalysisConfig, type BackgroundSave, type Progress, type UploadProgress } from "./backendAnalysis";
import { monitorBackgroundSave } from "./analysisLifecycle";
import type { FrameResult, PipelineOutput } from "./pipeline";

export type RackReport = PipelineOutput & { width: number; height: number; duration: number; elapsedSeconds: number; skipped: number };
export interface RackTask {
  file: File;
  config: AnalysisConfig;
  meta: { dur: number; w: number; h: number };
  background: { runKey: string; videoName: string };
  controller: AbortController;
  running: boolean;
  id: string | null;
  backgroundEvents: boolean;
  backgroundSave?: BackgroundSave;
  stage: string;
  upload?: UploadProgress;
  progress?: Progress<FrameResult>;
  previewFrames: Array<{ done: number; frame: FrameResult }>;
  live?: { events: PipelineOutput["events"]; log: string[] };
  report?: RackReport;
  result?: RackReport;
  error?: unknown;
  promise: Promise<void>;
}

let current: RackTask | null = null;
const listeners = new Set<(task: RackTask) => void>();
const emit = (task: RackTask) => { if (current === task) for (const listener of listeners) listener(task); };

export function activeRackTask() { return current; }

export function clearFinishedRackTask() {
  if (current && !current.running) current = null;
}

export function subscribeRackTask(listener: (task: RackTask) => void) {
  listeners.add(listener);
  if (current) listener(current);
  return () => { listeners.delete(listener); };
}

export function startRackTask(file: File, config: AnalysisConfig, meta: RackTask["meta"],
  background: { runKey: string; videoName: string }, resumeJobId?: string): RackTask {
  if (current?.running) throw new Error("A rack analysis is already running in this tab.");
  const controller = new AbortController();
  const task: RackTask = { file, config, meta, background, controller, running: true, id: null,
    backgroundEvents: false, stage: "Connecting to the Python analysis service…", previewFrames: [], promise: Promise.resolve() };
  current = task;
  const update = (values: Partial<RackTask>) => { Object.assign(task, values); emit(task); };
  task.promise = (async () => {
    try {
      const response = await analyzeUpload<RackReport>(file, { ...config, previewJpeg: false }, controller.signal,
        (progress) => {
          if (progress.done > (task.previewFrames.at(-1)?.done ?? 0)) {
            task.previewFrames.push({ done: progress.done, frame: progress.frame });
          }
          if (task.previewFrames.length > 6000) task.previewFrames.splice(0, 500);
          update({ progress });
        }, {
          retainJob: true, resumeJobId, background, uploadFirst: true, summaryFirst: true,
          onJob: ({ id, backgroundEvents }) => update({ id, backgroundEvents }),
          onBackgroundSave: backgroundSave => update({ backgroundSave }),
          onStage: stage => update({ stage }),
          onUploadProgress: upload => update({ upload }),
          onPreviewFrames: rows => {
            const previous = task.previewFrames.at(-1)?.done ?? 0;
            task.previewFrames.push(...rows.filter(row => row.done > previous));
            if (task.previewFrames.length > 6000) task.previewFrames.splice(0, task.previewFrames.length - 6000);
          },
          onLiveUpdate: live => update({ live }),
          onReport: report => update({ report }),
        });
      update({ id: response.id, backgroundEvents: response.backgroundEvents, result: response.result });
      if (response.backgroundEvents && response.id && task.backgroundSave?.saving) {
        void watchBackgroundSave(response.id, task, update);
      }
    } catch (error) {
      update({ error });
    } finally {
      update({ running: false });
    }
  })();
  emit(task);
  return task;
}

async function watchBackgroundSave(id: string, task: RackTask, update: (values: Partial<RackTask>) => void) {
  if (!task.backgroundSave) return;
  await monitorBackgroundSave(task.backgroundSave, async () => {
      const response = await authenticatedFetch(`/api/video-analysis/jobs/${id}`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error("Could not check server save status.");
      return response.json() as Promise<{ backgroundSave?: BackgroundSave }>;
    }, backgroundSave => update({ backgroundSave }), { active: () => current === task });
}

export async function retryRackTaskSave(task: RackTask): Promise<void> {
  if (!task.id) throw new Error("No server run is available to recover.");
  task.backgroundSave = await retryAnalysisSave(task.id);
  emit(task);
  void watchBackgroundSave(task.id, task, values => { Object.assign(task, values); emit(task); });
}
