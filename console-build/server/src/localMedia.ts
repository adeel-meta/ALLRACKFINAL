import { createWriteStream, statSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export const MAX_SOURCE_BYTES = 1024 * 1024 * 1024;
const MAX_MARKS_BYTES = 16 * 1024 * 1024;
const TTL_MS = 2 * 60 * 60 * 1000;
const MAX_SOURCES = 6;
const DEMUX = "matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,avi";
const INPUT_OPTIONS = ["-protocol_whitelist", "file", "-format_whitelist", DEMUX];
const ffmpeg = Bun.which("ffmpeg");
const ffprobe = Bun.which("ffprobe");

type Source = { dir: string; width: number; height: number; touched: number; busy: number };
const sources = new Map<string, Source>();

function error(message: string, status = 400) {
  return Response.json({ error: message }, { status });
}

async function remove(id: string, source: Source) {
  if (source.busy > 0) return false;
  sources.delete(id);
  await rm(source.dir, { recursive: true, force: true });
  return true;
}

const STUCK_BUSY_MS = 3 * 60 * 1000;

async function evictIdleSources(keep = MAX_SOURCES - 1) {
  const now = Date.now();
  for (const source of sources.values()) {
    if (source.busy > 0 && now - source.touched > STUCK_BUSY_MS) source.busy = 0;
  }
  while (activeUploads + sources.size > keep) {
    let oldest: { id: string; source: Source } | null = null;
    for (const [id, source] of sources) {
      if (source.busy > 0) continue;
      if (!oldest || source.touched < oldest.source.touched) oldest = { id, source };
    }
    if (!oldest) break;
    await remove(oldest.id, oldest.source);
  }
}

async function resetAllSources() {
  for (const [id, source] of [...sources]) {
    source.busy = 0;
    await rm(source.dir, { recursive: true, force: true }).catch(() => {});
    sources.delete(id);
  }
  activeUploads = 0;
}

const cleanupTimer = setInterval(() => {
  const cutoff = Date.now() - TTL_MS;
  for (const [id, source] of sources) {
    if (source.touched < cutoff) void remove(id, source).catch(console.error);
  }
}, 60_000);
cleanupTimer.unref();

async function inspect(dir: string, signal: AbortSignal) {
  const probe = Bun.spawn([ffprobe!, "-v", "error", ...INPUT_OPTIONS,
    "-select_streams", "v:0", "-show_entries", "stream=width,height",
    "-of", "json", "source"], { cwd: dir, stdout: "pipe", stderr: "ignore", signal });
  const result = await new Response(probe.stdout).json() as { streams?: Array<{ width: number; height: number }> };
  if (await probe.exited !== 0) throw new Error("Could not read this video file.");
  const { width = 0, height = 0 } = result.streams?.[0] ?? {};
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 ||
      width > 4096 || height > 4096 || width * height > 4096 * 2160) {
    throw new Error("Unsupported source frame size for local media processing.");
  }
  return { width, height };
}

function sampleResponse(source: Source, fps: number, signal: AbortSignal) {
  if (source.busy) return error("This video already has an active media job.", 409);
  source.busy++;
  let child: ReturnType<typeof Bun.spawn<"ignore", "pipe", "ignore">>;
  try {
    child = Bun.spawn([ffmpeg!, "-nostdin", "-v", "error", "-threads", "2",
      ...INPUT_OPTIONS, "-i", "source", "-map", "0:v:0", "-an",
      "-vf", `fps=${fps}:start_time=0:round=up:eof_action=pass`,
      "-threads", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"],
    { cwd: source.dir, stdin: "ignore", stdout: "pipe", stderr: "ignore", signal });
  } catch (cause) {
    source.busy--;
    throw cause;
  }
  void child.exited.then(() => { source.busy--; source.touched = Date.now(); });
  const reader = child.stdout.getReader();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await reader.read();
      if (next.done) {
        if (await child.exited !== 0) controller.error(new Error("Source decoding failed."));
        else controller.close();
      } else controller.enqueue(next.value);
    },
    async cancel() {
      child.kill();
      await reader.cancel();
      await child.exited;
    },
  });
  return new Response(stream, { headers: {
    "Content-Type": "application/octet-stream", "Cache-Control": "no-store",
    "X-Frame-Width": String(source.width), "X-Frame-Height": String(source.height),
  } });
}

async function encode(source: Source, args: string[], dest: string, signal: AbortSignal, maxBitrate?: number) {
  const mp4 = dest.endsWith(".mp4");
  const rate = maxBitrate ? ["-b:v", String(maxBitrate), "-maxrate", String(maxBitrate), "-bufsize", String(maxBitrate * 2)]
    : ["-crf", "23", "-b:v", "0"];
  const child = Bun.spawn([ffmpeg!, "-nostdin", "-v", "error", "-y", "-threads", "2",
    ...INPUT_OPTIONS, ...args, ...(args.includes("-filter_complex") ? ["-map", "[video]"] : ["-map", "0:v:0"]), "-an",
    ...(mp4 ? ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-movflags", "+faststart"] :
      ["-c:v", "libvpx", "-pix_fmt", "yuv420p", "-deadline", "realtime", "-cpu-used", "6", ...rate]),
    "-threads", "2", dest],
  { cwd: source.dir, stdin: "ignore", stdout: "ignore", stderr: "pipe", signal });
  const stderr = await new Response(child.stderr).text();
  if (await child.exited !== 0) {
    if (stderr) console.error("Local video encode failed:", stderr.slice(-1200));
    throw new Error("Local video encoding failed.");
  }
}

let activeUploads = 0;

export async function localMedia(req: Request, url: URL, enabled: boolean): Promise<Response> {
  if (!enabled || !ffmpeg || !ffprobe) return error("Local media service is unavailable.", 503);
  const origin = req.headers.get("origin");
  if ((origin && origin !== url.origin) || req.headers.get("sec-fetch-site") === "cross-site") {
    return error("Only this console may access local media.", 403);
  }
  if (req.method === "GET" && url.pathname === "/media/health") {
    return Response.json({ ok: true, sources: sources.size, uploads: activeUploads });
  }
  if (req.method === "POST" && url.pathname === "/media/reset") {
    await resetAllSources();
    return Response.json({ ok: true });
  }
  if (req.method === "POST" && url.pathname === "/media/source") {
    await evictIdleSources(0);
    if (activeUploads > 0) {
      await new Promise((r) => setTimeout(r, 300));
      if (activeUploads > 0 && sources.size === 0) activeUploads = 0;
    }
    if (activeUploads + sources.size >= MAX_SOURCES) {
      await resetAllSources();
    }
    if (!req.body) return error("Source video is empty.");
    if (Number(req.headers.get("content-length")) > MAX_SOURCE_BYTES) return error("Source video exceeds 1 GiB.", 413);
    activeUploads++;
    let dir: string | undefined;
    try {
      dir = await mkdtemp(join(tmpdir(), "allrack-media-"));
      let bytes = 0;
      await pipeline(
        Readable.fromWeb(req.body as unknown as Parameters<typeof Readable.fromWeb>[0]),
        new Transform({ transform(chunk: Buffer, _encoding, done) {
          bytes += chunk.length;
          if (bytes > MAX_SOURCE_BYTES) done(new Error("Source video exceeds 1 GiB."));
          else done(null, chunk);
        } }),
        createWriteStream(join(dir, "source"), { mode: 0o600 }),
        { signal: req.signal },
      );
      if (!bytes) throw new Error("Source video is empty.");
      const info = await inspect(dir, req.signal);
      const id = crypto.randomUUID();
      sources.set(id, { dir, ...info, touched: Date.now(), busy: 0 });
      dir = undefined;
      return Response.json({ id });
    } catch (cause) {
      return error(cause instanceof Error ? cause.message : "Could not stage this source.");
    } finally {
      activeUploads--;
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  }

  const match = /^\/media\/source\/([a-f0-9-]{36})(?:\/(samples|marked|clip|equipment))?$/.exec(url.pathname);
  const source = match && sources.get(match[1]!);
  if (!source || !match) return error("Source video is unavailable. Load it again.", 404);
  source.touched = Date.now();
  const mode = match[2];
  if (req.method === "DELETE" && !mode) {
    if (source.busy) return error("Media is still in use.", 409);
    await remove(match[1]!, source);
    return new Response(null, { status: 204 });
  }
  if (req.method === "GET" && mode === "samples") {
    const fps = Number(url.searchParams.get("fps"));
    if (!Number.isFinite(fps) || fps < 0.5 || fps > 5) return error("Invalid sampling rate.");
    return sampleResponse(source, fps, req.signal);
  }
  if (req.method !== "POST" || (mode !== "marked" && mode !== "clip" && mode !== "equipment")) return error("Unsupported media request.", 405);
  if (source.busy) return error("This video already has an active media job.", 409);
  source.busy++;
  const output = `${crypto.randomUUID()}.${mode === "clip" ? "webm" : "mp4"}`;
  const path = join(source.dir, output);
  let handedOff = false;
  try {
    if (mode === "marked" || mode === "equipment") {
      if (Number(req.headers.get("content-length")) > MAX_MARKS_BYTES) return error("Overlay is too large.", 413);
      const overlay = await req.arrayBuffer();
      if (overlay.byteLength > MAX_MARKS_BYTES) return error("Overlay is too large.", 413);
      await writeFile(join(source.dir, "marks.ass"), new Uint8Array(overlay));
      await encode(source, ["-i", "source", "-vf", mode === "marked"
        ? "fps=30,ass=marks.ass"
        : "fps=25,ass=marks.ass,scale=w='min(1280,iw)':h=-2"], output, req.signal);
    } else {
      // Accept old single-interval clients and new holding/outcome excerpts.
      let windows: Array<{ start: number; end: number }>;
      try {
        windows = url.searchParams.has("windows") ? JSON.parse(url.searchParams.get("windows")!) :
          [{ start: Number(url.searchParams.get("start")), end: Number(url.searchParams.get("end")) }];
      } catch { return error("Invalid evidence windows."); }
      if (!Array.isArray(windows) || windows.length < 1 || windows.length > 2 || windows.some((w, i) =>
        !w || !Number.isFinite(w.start) || !Number.isFinite(w.end) || w.start < 0 || w.end <= w.start || w.end > 86400 ||
        (i > 0 && w.start < windows[i-1]!.end))) return error("Invalid evidence windows.");
      const seconds = windows.reduce((sum, w) => sum + w.end - w.start, 0);
      const rate = Math.min(2_000_000, Math.floor(64 * 1024 ** 2 * 8 / seconds));
      const args = windows.flatMap((w, i) => [...(i ? INPUT_OPTIONS : []), "-ss", String(w.start), "-t", String(w.end - w.start), "-i", "source"]);
      const filter = "fps=20,scale=w='min(960,iw)':h=-2";
      if (windows.length === 1) args.push("-vf", filter);
      else args.push("-filter_complex_threads", "1", "-filter_complex",
        `[0:v]${filter},setpts=PTS-STARTPTS[a];[1:v]${filter},setpts=PTS-STARTPTS[b];[a][b]concat=n=2:v=1:a=0[video]`);
      await encode(source, args, output, req.signal, rate);
    }
    const size = statSync(path).size;
    if (size < 100) throw new Error("Encoded video is empty.");
    // The opened stream owns cleanup, including a cancelled download.
    const reader = Bun.file(path).stream().getReader();
    const finish = () => { source.busy--; void rm(path, { force: true }).catch(console.error); };
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const next = await reader.read();
          if (next.done) { finish(); controller.close(); }
          else controller.enqueue(next.value);
        } catch (cause) { finish(); controller.error(cause); }
      },
      async cancel() {
        try { await reader.cancel(); } finally { finish(); }
      },
    });
    handedOff = true;
    return new Response(body, {headers: { "Content-Type": mode === "clip" ? "video/webm" : "video/mp4", "Content-Length": String(size), "Cache-Control": "no-store" }});
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : "Could not encode this video.", 422);
  } finally {
    if (!handedOff) {
      source.busy--;
      await rm(path, { force: true });
    }
  }
}
