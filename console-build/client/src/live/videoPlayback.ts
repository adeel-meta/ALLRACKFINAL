import { fmtClock } from "../shared";
import type { FrameResult, LiveEvent } from "./pipeline";

function waitForVideo(video: HTMLVideoElement, event: "seeked" | "loadeddata", ready: () => boolean, signal?: AbortSignal, timeoutMs = 12000) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (ready()) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error("The browser did not decode the requested video frame. Try the local media service.")), timeoutMs);
    function finish(error?: unknown) {
      clearTimeout(timer);
      video.removeEventListener(event, onReady);
      video.removeEventListener("error", onError);
      signal?.removeEventListener("abort", onAbort);
      if (error) reject(error);
      else resolve();
    }
    function onReady() { if (ready()) finish(); }
    function onError() { finish(new Error("Could not decode this video.")); }
    function onAbort() { finish(signal?.reason); }
    video.addEventListener(event, onReady);
    video.addEventListener("error", onError);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function seekVideo(video: HTMLVideoElement, t: number, signal?: AbortSignal, timeoutMs = 12000) {
  const target = Math.max(0, Math.min(t, Math.max(0, (video.duration || t) - 0.01)));
  const ready = () => !video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - target) < 0.04;
  if (ready()) return Promise.resolve();
  video.currentTime = target;
  return waitForVideo(video, "seeked", ready, signal, timeoutMs);
}

export function waitReady(video: HTMLVideoElement, signal?: AbortSignal) {
  return waitForVideo(video, "loadeddata", () => !video.seeking && video.readyState >= 2, signal);
}

const LIVE_PREVIEW_TIMEOUT_MS = 4500;
const LIVE_PREVIEW_TOLERANCE_SEC = 0.12;

function clampTimelineTime(video: HTMLVideoElement, t: number) {
  return Math.max(0, Math.min(t, Math.max(0, (video.duration || t) - 0.01)));
}

/** Prefer rolling forward for 1 fps live samples; jump back only when the operator scrubs. */
async function advanceVideoToLiveTime(video: HTMLVideoElement, t: number, signal?: AbortSignal) {
  const target = clampTimelineTime(video, t);
  if (signal?.aborted) return;
  if (video.readyState < 2) await waitReady(video, signal).catch(() => undefined);
  if (signal?.aborted) return;
  const delta = target - video.currentTime;
  if (Math.abs(delta) <= LIVE_PREVIEW_TOLERANCE_SEC) return;
  video.pause();
  if (delta < -0.25) {
    await seekVideo(video, target, signal, LIVE_PREVIEW_TIMEOUT_MS);
    return;
  }
  if (delta <= 2.6) {
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: unknown) => {
        clearTimeout(timer);
        video.removeEventListener("timeupdate", onTime);
        video.removeEventListener("ended", onEnd);
        video.removeEventListener("error", onError);
        signal?.removeEventListener("abort", onAbort);
        video.pause();
        if (error) reject(error);
        else resolve();
      };
      const onTime = () => {
        if (video.currentTime >= target - 0.05) finish();
      };
      const onEnd = () => finish();
      const onError = () => finish(new Error("Could not decode this video."));
      const onAbort = () => finish(signal?.reason);
      const timer = setTimeout(() => finish(new Error("Live preview timed out.")), LIVE_PREVIEW_TIMEOUT_MS);
      video.addEventListener("timeupdate", onTime);
      video.addEventListener("ended", onEnd);
      video.addEventListener("error", onError);
      signal?.addEventListener("abort", onAbort, { once: true });
      video.playbackRate = 1;
      void video.play().then(() => {
        if (video.currentTime >= target - 0.05) finish();
      }).catch(finish);
    }).catch(() => seekVideo(video, target, signal, LIVE_PREVIEW_TIMEOUT_MS));
    return;
  }
  await seekVideo(video, target, signal, LIVE_PREVIEW_TIMEOUT_MS);
}

function drawVideoFrame(canvas: HTMLCanvasElement, video: HTMLVideoElement, w: number, h: number, t: number) {
  const target = clampTimelineTime(video, t);
  if (video.readyState < 2 || Math.abs(video.currentTime - target) > LIVE_PREVIEW_TOLERANCE_SEC) return;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  canvas.getContext("2d")?.drawImage(video, 0, 0, w, h);
}

/** One decoder seek/play at a time; never queue every progress tick (that stalls WebM for minutes). */
export function createLivePreviewPainter(video: HTMLVideoElement, canvas: HTMLCanvasElement) {
  let generation = 0;
  let inFlight = false;
  let pending: { t: number; w: number; h: number; gen: number; signal?: AbortSignal } | null = null;

  const drain = async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      while (pending) {
        const job = pending;
        pending = null;
        const { t, w, h, gen, signal } = job;
        if (signal?.aborted || gen !== generation) continue;
        try {
          await advanceVideoToLiveTime(video, t, signal);
        } catch {
          continue;
        }
        if (signal?.aborted || gen !== generation) continue;
        drawVideoFrame(canvas, video, w, h, t);
      }
    } finally {
      inFlight = false;
      if (pending) void drain();
    }
  };

  return (t: number, w: number, h: number, signal?: AbortSignal) => {
    const gen = ++generation;
    pending = { t, w, h, gen, signal };
    void drain();
  };
}

export async function recordClipAt(
  video: HTMLVideoElement,
  vw: number,
  vh: number,
  start: number,
  end: number,
): Promise<Blob> {
  if (!Number.isFinite(end) || end <= start || vw <= 0 || vh <= 0) {
    throw new Error("The event is outside the loaded video's timeline.");
  }
  if (document.hidden) throw new Error("Keep this tab visible while recording video.");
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
  let onVisibility: (() => void) | undefined;
  let previousTime = video.currentTime;
  try {
    video.muted = true;
    video.playbackRate = 1;
    const active = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2_500_000 });
    recorder = active;
    const chunks: Blob[] = [];
    active.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    const blob = await new Promise<Blob>((resolve, reject) => {
      onVisibility = () => { if (document.hidden) reject(new Error("Video recording interrupted because the tab was hidden.")); };
      document.addEventListener("visibilitychange", onVisibility);
      active.onerror = () => reject(new Error("Event video recording failed. Retry saving it."));
      active.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
      timer = setTimeout(() => reject(new Error("Event video recording timed out. Keep the Lab open and retry.")), (end - start) * 1000 + 15000);
      const draw = () => {
        try {
          if (video.currentTime - previousTime > 0.4) throw new Error("Event recording skipped source footage. Retry with the local media service.");
          previousTime = video.currentTime;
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
    if (onVisibility) document.removeEventListener("visibilitychange", onVisibility);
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
  let lo = 0, hi = frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (frames[mid]!.t <= t) lo = mid + 1;
    else hi = mid;
  }
  const frame = frames[lo - 1];
  return frame && t - frame.t <= 2.05 ? frame : null;
}

/** Plays the tested video once and burns the lab overlay plus event
 *  labels into a WebM the operator can download. */
export async function recordMarkedVideo(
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
  const end = Number.isFinite(video.duration) ? video.duration : lastT;
  if (end <= 0 || vw <= 0 || vh <= 0) throw new Error("This run has no video to mark.");
  if (document.hidden) throw new Error("Keep this tab visible while recording video.");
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
  let onVisibility: (() => void) | undefined;
  let previousTime = video.currentTime;
  try {
    video.muted = true;
    video.playbackRate = 1;
    const active = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3_500_000 });
    recorder = active;
    const chunks: Blob[] = [];
    active.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    const blob = await new Promise<Blob>((resolve, reject) => {
      onVisibility = () => { if (document.hidden) reject(new Error("Video recording interrupted because the tab was hidden.")); };
      document.addEventListener("visibilitychange", onVisibility);
      active.onerror = () => reject(new Error("Marked video recording failed."));
      active.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
      timer = setTimeout(() => reject(new Error("Marked video recording timed out. Keep this tab open and try again.")), end * 1000 + 20000);
      const draw = () => {
        if (shouldStop()) { reject(new Error("Marked video export cancelled.")); return; }
        const t = video.currentTime;
        try {
          if (t - previousTime > 0.4) throw new Error("Marked recording skipped source footage. Retry with the local media service.");
          previousTime = t;
          const observation = nearestFrame(frames, t);
          paint(observation?.reused ? null : observation);
          ctx.drawImage(video, 0, 0, width, height);
          if (overlay.width > 0 && overlay.height > 0) ctx.drawImage(overlay, 0, 0, width, height);
          const near = events.filter((event) => t >= event.t && t <= event.t + 2.2);
          ctx.fillStyle = "rgba(8,12,24,0.72)";
          ctx.fillRect(0, 0, width, Math.max(36, height * 0.07));
          ctx.fillStyle = "#fff";
          ctx.font = `700 ${Math.max(16, width / 48)}px Inter, sans-serif`;
          const banner = near.length
            ? near.map((event) => `${event.kind}${event.slot != null ? ` · slot ${event.slot + 1}` : ""}${event.identity ? ` · ${event.identity}` : event.trackId != null ? ` · T${event.trackId}` : ""}${event.scored ? ` · ${event.points > 0 ? "+" : ""}${event.points}` : ""}`).join("    ")
            : observation?.reused ? "Fast scan: detections reused"
              : observation ? `Observed ${observation.t.toFixed(2)}s` : "No observation";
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
    if (onVisibility) document.removeEventListener("visibilitychange", onVisibility);
    if (timer) clearTimeout(timer);
    cancelAnimationFrame(frameId);
    video.pause();
    if (recorder && recorder.state !== "inactive") recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
    video.muted = muted;
    video.playbackRate = rate;
  }
}

