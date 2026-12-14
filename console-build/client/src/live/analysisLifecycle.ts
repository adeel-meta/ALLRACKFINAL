import type { AnalysisStatus, BackgroundSave } from "./backendAnalysis";

export function analysisStage(status: AnalysisStatus<unknown>): string | undefined {
  const stages: Record<string, string> = {
    uploading: "Uploading video. Analysis starts after the complete upload.",
    queued: "Upload complete. Waiting for the analysis worker…",
    analysing: "Analysing video…",
    analyzing: "Analysing video…",
    verifying_events: "Frames analysed. Verifying event evidence…",
    report_ready: "Report ready. Preparing event videos…",
    completing_evidence: "Report ready. Preparing event videos…",
    encoding_evidence: "Report ready. Encoding event videos…",
    saving: "Analysis complete. Saving the report and event videos…",
  };
  if (status.stage && stages[status.stage]) return stages[status.stage];
  if (status.reportReady && status.status === "running") return stages.report_ready;
  const p = status.progress;
  if (p && (p.framesComplete || (!p.sourceFrames && p.total > 0 && p.done >= p.total))) {
    return "Frames analysed. Verifying results and preparing event videos…";
  }
  return undefined;
}

/** A successful HTTP response without save state is not evidence of an active saver. */
export async function monitorBackgroundSave(initial: BackgroundSave,
  read: () => Promise<{ backgroundSave?: BackgroundSave }>,
  update: (state: BackgroundSave) => void,
  options: { wait?: () => Promise<void>; active?: () => boolean; deadlineMs?: number } = {},
): Promise<void> {
  let state = initial;
  let failures = 0;
  let missing = 0;
  const deadline = Date.now() + (options.deadlineMs ?? 5 * 60_000);
  const wait = options.wait ?? (() => new Promise<void>(resolve => setTimeout(resolve, 2000)));
  while (state.saving && (options.active?.() ?? true) && Date.now() < deadline) {
    await wait();
    if (!(options.active?.() ?? true)) return;
    try {
      const observation = await read();
      if (!observation.backgroundSave) {
        if (++missing < 3) continue;
        update({ ...state, saving: false, status: "supervisor_missing",
          error: "The report save worker is unavailable. Retry server save to recover this run." });
        return;
      }
      missing = failures = 0;
      state = observation.backgroundSave;
      update(state);
    } catch {
      if (++failures < 3) continue;
      update({ ...state, saving: false, status: "retryable_error",
        error: "Could not check report save status. Sign in if requested, then retry server save." });
      return;
    }
  }
  if (state.saving && (options.active?.() ?? true)) {
    update({ ...state, saving: false, status: "retryable_error",
      error: "Saving has not completed. Retry server save to check and recover the same run." });
  }
}
