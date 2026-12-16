// Standalone local server for the ALL Rack Operator Console.
// Run from console-build:  bun server-local.ts
// UI: ../console-export/dist   DB: DATABASE_URL (Postgres operator_console schema)

import { chmodSync, existsSync, mkdirSync, renameSync, unlinkSync } from "node:fs";
import { resolve, sep } from "node:path";
import { openConsoleDatabase } from "./server/src/postgres";
import { and, eq } from "drizzle-orm";
import { Actions } from "./server/src/actions";
import * as schema from "./server/src/schema";
import { clipsDir } from "./server/src/dbMaintenance";
import { isOperator, operatorSession } from "./server/src/operatorSession";
import { localMedia, MAX_SOURCE_BYTES } from "./server/src/localMedia";
import { portraitDimensions } from "./server/src/memberPhotoValidation";
import { findMemberPortrait, memberPortraitUpdates, portraitColumn } from "./server/src/memberPortraits";
import { backgroundMetadata, finishBackgroundEvents, publishReportActors, storeBackgroundEvent } from "./server/src/analysisBackground";
import { AnalysisSupervisors, missingSupervisor } from "./server/src/analysisSupervisors";
import { analysisSummary } from "./server/src/analysisSummary";
import { retryPortraitCleanup } from "./server/src/memberCleanup";
import { localApi } from "../console-export/local-api.js";

const PORT = Number(process.env.CONSOLE_PORT ?? 8130);
const ROOT = import.meta.dir;
const EXPORT_DIR = existsSync(resolve(ROOT, "dist/index.html")) ? ROOT : resolve(ROOT, "../console-export");
const DIST_DIR = resolve(EXPORT_DIR, "dist");
const DATA_DIR = process.env.CONSOLE_DATA_DIR
  ? resolve(ROOT, process.env.CONSOLE_DATA_DIR)
  : resolve(EXPORT_DIR, "data");
const CLIPS_DIR = clipsDir(DATA_DIR);
const MEMBER_PHOTOS_DIR = resolve(DATA_DIR, "member-photos");
const MAX_CLIP_BYTES = 80 * 1024 * 1024;
const MAX_MEMBER_PHOTOS_BYTES = 6 * 1024 * 1024;


mkdirSync(DATA_DIR, { recursive: true });
mkdirSync(CLIPS_DIR, { recursive: true });
mkdirSync(MEMBER_PHOTOS_DIR, { recursive: true, mode: 0o700 });
chmodSync(MEMBER_PHOTOS_DIR, 0o700);
const db = await openConsoleDatabase();

const ctx = {
  slug: "all-rack-operator-console-2",
  invocationId: `local-${Date.now()}`,
  spaceDir: ROOT,
  db: () => db as never,
  invalidateQueries: () => {},
  executePrivileged: () => {
    throw new Error("privileged actions are not available in the local console");
  },
  blobs: new Proxy(
    {},
    {
      get() {
        throw new Error("blobs are not available in the local console");
      },
    },
  ),
};

type ActionDef = {
  request: { safeParse: (v: unknown) => { success: boolean; data?: unknown; error?: { issues: unknown } } };
  response: { safeParse: (v: unknown) => { success: boolean; data?: unknown } };
  handler: (ctx: unknown, args: never) => Promise<unknown>;
};

async function dispatch(
  name: string,
  args: unknown,
): Promise<{ status: number; body: unknown }> {
  const def = (Actions as Record<string, ActionDef | undefined>)[name];
  if (!def) {
    return { status: 404, body: { error: `unknown action: ${name}` } };
  }
  const parsed = def.request.safeParse(args ?? {});
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: `invalid args: ${JSON.stringify(parsed.error?.issues ?? [])}` },
    };
  }
  try {
    const result = await def.handler(ctx, parsed.data as never);
    const checked = def.response.safeParse(result);
    if (!checked.success) {
      return { status: 500, body: { error: "response validation failed" } };
    }
    return { status: 200, body: { data: checked.data } };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { status: 400, body: { error: message } };
  }
}

function sameOrigin(req: Request, url: URL): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    const o = new URL(origin);
    return o.hostname === url.hostname && o.port === url.port;
  } catch {
    return false;
  }
}

function clipEventId(pathname: string, suffix: string): string | null {
  const m = pathname.match(new RegExp(`^/clips/(EV-\\d+)${suffix}$`));
  return m?.[1] ?? null;
}

async function resolvePortraitFilename(member: typeof schema.members.$inferSelect, pose: "front" | "right" | "left") {
  const filename = findMemberPortrait(MEMBER_PHOTOS_DIR, member, pose);
  if (filename && (member[portraitColumn(pose)] !== filename || !member.faceEnrolled)) {
    await db.update(schema.members).set({
      [portraitColumn(pose)]: filename, faceEnrolled: true,
    }).where(eq(schema.members.id, member.id));
  }
  return filename;
}

async function syncMemberPortraits(member: typeof schema.members.$inferSelect) {
  const updates = memberPortraitUpdates(MEMBER_PHOTOS_DIR, member);
  if (Object.keys(updates).length) {
    await db.update(schema.members).set(updates).where(eq(schema.members.id, member.id));
  }
}

async function syncAllMemberPortraitsFromDisk() {
  for (const member of await db.select().from(schema.members)) {
    await syncMemberPortraits(member);
  }
}

async function startVideoAnalysis(req: Request, url: URL) {
  const size = Number(req.headers.get("content-length"));
  if (!Number.isSafeInteger(size) || size < 1 || size > 1024 * 1024) {
    return Response.json({ error: "Invalid analysis configuration size." }, { status: 400 });
  }
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Invalid analysis configuration." }, { status: 400 });
  }
  const { background, liveEvidence: _liveEvidence, ...config } = body;
  const requested = background === undefined ? null : backgroundMetadata.safeParse(background);
  if (requested && (!requested.success || config.equipmentOnly === true)) {
    return Response.json({ error: "Invalid background rack analysis settings." }, { status: 400 });
  }
  const gallery: Array<{ id: number; files: string[] }> = [];
  if (config.equipmentOnly !== true) {
    const eligible = await db.select().from(schema.members)
      .where(and(eq(schema.members.faceEnrolled, true), eq(schema.members.trackAcross, true)));
    for (const member of eligible) {
      const files = (["front", "right", "left"] as const)
        .map(pose => findMemberPortrait(MEMBER_PHOTOS_DIR, member, pose))
        .filter(name => name !== null);
      if (files.length) gallery.push({ id: member.id, files });
    }
  }
  const headers = new Headers(req.headers);
  headers.delete("content-length");
  const create = (enableBackground: boolean) => localApi(new Request(req.url, { method: "POST", headers,
    body: JSON.stringify({ ...config, memberGallery: gallery, ...(enableBackground ? { liveEvidence: true } : {}) }),
    signal: req.signal,
  }), url);
  let response = await create(requested !== null);
  if (requested?.success && response?.status === 422) {
    // Older Python services reject the new config option before allocating a job.
    await response.body?.cancel().catch(() => {});
    response = await create(false);
  }
  if (!requested?.success || !response?.ok) return response;
  const creation = await response.json().catch(() => null);
  if (!creation || typeof creation.id !== "string" || !/^[a-f0-9]{32}$/.test(creation.id)) {
    return Response.json({ error: "Python returned an invalid job receipt." }, { status: 502 });
  }
  if (creation.backgroundEvents !== true) return Response.json(creation, { status: response.status });

  try {
    const state = await supervisors.create(creation.id, requested.data, config);
    return Response.json({ ...creation, backgroundSave: state }, { status: response.status });
  } catch (error) {
    console.error("Could not persist analysis supervisor", error);
    const endpoint = new URL(`/api/video-analysis/jobs/${creation.id}`, url);
    await localApi(new Request(endpoint, { method: "DELETE" }), endpoint);
    return Response.json({ error: "Could not save the job receipt. Check server storage and retry." }, { status: 503 });
  }
}

async function handleVideoAnalysis(req: Request, url: URL) {
  if (req.method === "POST" && url.pathname === "/api/video-analysis/jobs") return startVideoAnalysis(req, url);
  if (req.method === "GET" && url.searchParams.get("view") === "summary"
      && /^\/api\/video-analysis\/jobs\/[a-f0-9]{32}\/(result|report)$/.test(url.pathname)) {
    return analysisSummary(path => {
      const endpoint = new URL(path, url);
      return localApi(req, endpoint);
    }, url.pathname);
  }
  const retrySave = /^\/api\/video-analysis\/jobs\/([a-f0-9]{32})\/retry-save$/.exec(url.pathname)?.[1];
  if (retrySave && req.method === "POST") {
    const endpoint = new URL(`/api/video-analysis/jobs/${retrySave}/retry-evidence`, url);
    const evidence = await localApi(new Request(endpoint, { method: "POST", signal: req.signal }), endpoint);
    if (!evidence?.ok) return evidence ?? new Response("Backend unavailable", { status: 502 });
    const recovered = await evidence.json() as { status: string };
    const state = await supervisors.retry(retrySave, recovered.status === "running");
    return Response.json({ backgroundSave: state ?? missingSupervisor() }, { status: state ? 202 : 409 });
  }
  const id = /^\/api\/video-analysis\/jobs\/([a-f0-9]{32})$/.exec(url.pathname)?.[1];
  const state = id ? supervisors.state(id) : undefined;
  if (state?.saving && req.method === "DELETE") {
    return Response.json({ ok: true, backgroundEvents: true }, { status: 202 });
  }
  const response = await localApi(req, url);
  const retry = /^\/api\/video-analysis\/jobs\/([a-f0-9]{32})\/retry$/.exec(url.pathname)?.[1];
  if (retry && req.method === "POST" && response?.ok) await supervisors.retry(retry, true);
  if (id && req.method === "GET" && response?.ok) {
    const data = await response.json();
    return Response.json({ ...data, ...(state || data.backgroundEvents ? {
      backgroundEvents: true, backgroundSave: state ?? missingSupervisor(),
    } : {}) }, { headers: { "Cache-Control": "no-store" } });
  }
  return response;
}

async function handleMemberPhotos(req: Request, url: URL): Promise<Response> {
  if (url.pathname === "/member-photos/health") {
    return req.method === "GET" ? Response.json({ ok: true, version: 1 }, { headers: { "Cache-Control": "no-store" } })
      : new Response(null, { status: 405 });
  }
  const match = /^\/member-photos\/(\d+)(?:\/(front|right|left))?$/.exec(url.pathname);
  if (!match) return new Response("Not found", { status: 404 });
  const id = Number(match[1]);
  const pose = match[2] as "front" | "right" | "left" | undefined;
  const [member] = await db.select().from(schema.members).where(eq(schema.members.id, id)).limit(1);
  if (!member) return new Response("Member not found", { status: 404 });
  if ((req.method === "GET" || req.method === "HEAD") && pose) {
    const filename = await resolvePortraitFilename(member, pose);
    if (!filename) return new Response("Portrait unavailable", { status: 404 });
    const file = Bun.file(resolve(MEMBER_PHOTOS_DIR, String(id), filename));
    if (!(await file.exists())) return new Response("Portrait unavailable", { status: 404 });
    const headers = { "Content-Type": "image/jpeg", "Content-Length": String(file.size), "Cache-Control": "private, no-store" };
    return req.method === "HEAD" ? new Response(null, { headers }) : new Response(file, { headers });
  }
  if (req.method !== "POST" || pose) return new Response(null, { status: 405 });
  if (!sameOrigin(req, url)) return new Response("Forbidden", { status: 403 });
  const declared = req.headers.get("content-length");
  const length = declared === null ? 0 : Number(declared);
  if (!Number.isInteger(length) || length > MAX_MEMBER_PHOTOS_BYTES) {
    return Response.json({ error: "Three JPEG portraits must total less than 6 MB." }, { status: 413 });
  }
  const contentType = req.headers.get("content-type");
  if (!contentType?.startsWith("multipart/form-data;")) return Response.json({ error: "Send three portrait files." }, { status: 415 });
  let data: FormData;
  try {
    const reader = req.body?.getReader();
    if (!reader) throw new Error("No portrait body");
    const chunks: Uint8Array[] = [];
    let received = 0;
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      received += next.value.byteLength;
      if (received > MAX_MEMBER_PHOTOS_BYTES) {
        await reader.cancel();
        return Response.json({ error: "Three JPEG portraits must total less than 6 MB." }, { status: 413 });
      }
      chunks.push(next.value);
    }
    data = await new Response(new Blob(chunks), { headers: { "Content-Type": contentType } }).formData();
  }
  catch { return Response.json({ error: "Could not read the portrait upload." }, { status: 400 }); }
  const poses = ["front", "right", "left"] as const;
  const images: Uint8Array[] = [];
  for (const key of poses) {
    const file = data.get(key);
    if (!(file instanceof File) || file.size < 100 || file.size > 2 * 1024 * 1024) {
      return Response.json({ error: `A valid ${key} JPEG portrait is required.` }, { status: 400 });
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!portraitDimensions(bytes)) return Response.json({ error: `The ${key} portrait is not a valid high-resolution JPEG.` }, { status: 400 });
    images.push(bytes);
  }
  const directory = resolve(MEMBER_PHOTOS_DIR, String(id));
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  const filenames = poses.map(p => `${p}-${crypto.randomUUID()}.jpg`);
  const written: string[] = [];
  try {
    for (let i = 0; i < poses.length; i++) {
      const path = resolve(directory, filenames[i]!);
      if (await Bun.write(path, images[i]!) !== images[i]!.byteLength) throw new Error("Incomplete portrait write.");
      written.push(path);
      chmodSync(path, 0o600);
    }
    await db.update(schema.members).set({
      photoFront: filenames[0]!, photoRight: filenames[1]!, photoLeft: filenames[2]!, faceEnrolled: true,
    }).where(eq(schema.members.id, id));
    return Response.json({ ok: true, memberId: id, poses });
  } catch {
    for (const path of written) try { unlinkSync(path); } catch { /* only newly created files */ }
    return Response.json({ error: "Could not save the portraits. Retry without adding another member." }, { status: 500 });
  }
}

async function handleClipPost(req: Request, url: URL): Promise<Response> {
  const id = clipEventId(url.pathname, "");
  if (!id) return Response.json({ error: "invalid clip path" }, { status: 400 });
  if (!sameOrigin(req, url)) return new Response("Forbidden", { status: 403 });
  const [event] = await db.select({ id: schema.events.id }).from(schema.events).where(eq(schema.events.id, id)).limit(1);
  if (!event) return Response.json({ error: "event not found" }, { status: 404 });
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > MAX_CLIP_BYTES) return Response.json({ error: "clip too large" }, { status: 413 });
  let buf: ArrayBuffer;
  try {
    buf = await req.arrayBuffer();
  } catch {
    return Response.json({ error: "video upload interrupted" }, { status: 400 });
  }
  return storeEventClip(id, buf);
}

async function handleAnalysisClipCopy(req: Request, url: URL, id: string): Promise<Response> {
  if (!sameOrigin(req, url)) return new Response("Forbidden", { status: 403 });
  const size = Number(req.headers.get("content-length"));
  if (!Number.isSafeInteger(size) || size < 1 || size > 512) {
    return Response.json({ error: "Invalid event clip request." }, { status: 400 });
  }
  const { jobId, clip } = await req.json().catch(() => null) ?? {};
  if (typeof jobId !== "string" || !/^[a-f0-9]{32}$/.test(jobId)
      || typeof clip !== "string" || !/^event-\d+\.mp4$/.test(clip)) {
    return Response.json({ error: "Invalid analysis clip reference." }, { status: 400 });
  }
  const [event] = await db.select({ clip: schema.events.clip }).from(schema.events)
    .where(eq(schema.events.id, id)).limit(1);
  if (!event) return Response.json({ error: "Event not found." }, { status: 404 });
  if (event.clip === `${id}.mp4` || event.clip === `${id}.webm`) {
    const file = Bun.file(resolve(CLIPS_DIR, event.clip));
    if (await file.exists() && file.size > 0) {
      return Response.json({ ok: true, clip: event.clip, bytes: file.size });
    }
  }
  const source = new URL(`/api/video-analysis/jobs/${jobId}/clips/${clip}`, url);
  const response = await localApi(new Request(source, { signal: AbortSignal.timeout(180_000) }), source);
  if (response?.status === 404) {
    return Response.json({ error: "This analysis video expired. In Events, use Attach original video to recover the clip." }, { status: 410 });
  }
  if (!response?.ok) {
    return Response.json({ error: "Could not retrieve the analysis video. Retry saving the event videos." }, { status: 502 });
  }
  const bytes = Number(response.headers.get("content-length"));
  if (bytes > MAX_CLIP_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    return Response.json({ error: "Clip exceeds the event video size limit." }, { status: 413 });
  }
  const buffer = await response.arrayBuffer().catch(() => null);
  if (!buffer) return Response.json({ error: "Analysis video transfer was interrupted. Retry saving the event videos." }, { status: 502 });
  return storeEventClip(id, buffer);
}

async function storeEventClip(id: string, buf: ArrayBuffer): Promise<Response> {
  if (buf.byteLength > MAX_CLIP_BYTES) return Response.json({ error: "clip too large" }, { status: 413 });
  const magic = new Uint8Array(buf, 0, Math.min(12, buf.byteLength));
  const webm = magic[0] === 0x1a && magic[1] === 0x45 && magic[2] === 0xdf && magic[3] === 0xa3;
  const mp4 = magic.length >= 12 && String.fromCharCode(...magic.subarray(4, 8)) === "ftyp";
  if (!webm && !mp4) return Response.json({ error: "Invalid WebM or MP4 video" }, { status: 400 });
  const fname = `${id}.${mp4 ? "mp4" : "webm"}`;
  const temporary = resolve(CLIPS_DIR, `.${id}-${crypto.randomUUID()}.upload`);
  try {
    const written = await Bun.write(temporary, buf);
    if (written !== buf.byteLength) throw new Error("Incomplete video write");
    // Readers see the complete file before the database advertises its availability.
    renameSync(temporary, resolve(CLIPS_DIR, fname));
    await db.update(schema.events).set({ clip: fname }).where(eq(schema.events.id, id));
    return Response.json({ ok: true, clip: fname, bytes: written });
  } catch {
    return Response.json({ error: "Could not store the event video. Retry the upload." }, { status: 500 });
  } finally {
    try { unlinkSync(temporary); } catch { /* Renamed files no longer have a temporary path. */ }
  }
}

async function handleClipGet(req: Request, url: URL): Promise<Response | null> {
  const id = clipEventId(url.pathname, "\\.(?:mp4|webm)");
  if (!id) return null;
  const name = url.pathname.slice("/clips/".length);
  const [event] = await db.select({ clip: schema.events.clip }).from(schema.events).where(eq(schema.events.id, id)).limit(1);
  if (event?.clip !== name) return new Response("Event video is not available", { status: 404 });
  return serveRangedFile(req, Bun.file(resolve(CLIPS_DIR, name)), name.endsWith(".mp4") ? "video/mp4" : "video/webm");
}

async function serveRangedFile(req: Request, file: Bun.BunFile, type: string): Promise<Response> {
  if (!(await file.exists())) return new Response("Not found", { status: 404 });
  const size = file.size;
  const headers = { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": String(size), "Cache-Control": "no-store" };
  if (req.method === "HEAD") return new Response(null, { headers });
  const range = req.headers.get("range");
  if (!range) {
    return new Response(file, { headers });
  }
  const m = /^bytes=(\d*)-(\d*)$/.exec(range);
  const unsatisfied = () => new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  if (!m || (!m[1] && !m[2])) return unsatisfied();
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return unsatisfied();
  const chunk = file.slice(start, end + 1);
  return new Response(chunk, {
    status: 206,
    headers: {
      "Content-Type": type,
      "Accept-Ranges": "bytes",
      "Content-Range": `bytes ${start}-${end}/${size}`,
      "Content-Length": String(end - start + 1),
      "Cache-Control": "no-store",
    },
  });
}

function serveStatic(pathname: string): Bun.BunFile | null {
  const rel = pathname === "/" ? "/index.html" : pathname;
  const resolved = resolve(DIST_DIR, `.${rel}`);
  if (resolved !== DIST_DIR && !resolved.startsWith(DIST_DIR + sep)) {
    return null;
  }
  return Bun.file(resolved);
}

const supervisors = new AnalysisSupervisors(resolve(DATA_DIR, "analysis-jobs"), (_id, meta, signal) => ({
  get: path => {
    const endpoint = new URL(path, "http://localhost");
    return localApi(new Request(endpoint, { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) }), endpoint);
  },
  saveReport: async args => {
    const result = await dispatch("saveLiveRun", args);
    const data = result.body as { data?: { runId?: number }; error?: string };
    if (result.status !== 200 || typeof data.data?.runId !== "number") throw new Error(data.error ?? "No saved report ID.");
    return data.data.runId;
  },
  publishActors: actors => publishReportActors(db, meta, actors),
  saveEvent: (event, clip, final) => storeBackgroundEvent(db, CLIPS_DIR, MAX_CLIP_BYTES, meta, event, clip, final),
  finishEvents: keys => finishBackgroundEvents(db, meta, keys),
}));
await supervisors.restore();
await retryPortraitCleanup(db, ROOT);
await syncAllMemberPortraitsFromDisk();

let server: ReturnType<typeof Bun.serve>;
try {
  server = Bun.serve({
    port: PORT,
    hostname: process.env.CONSOLE_HOST ?? "127.0.0.1",
    idleTimeout: 120,
    // Slightly above the Python cap so over-limit uploads reach the backend and return JSON detail.
    maxRequestBodySize: MAX_SOURCE_BYTES + 32 * 1024 * 1024,
    async fetch(req) {
      const url = new URL(req.url);
      const peer = server.requestIP(req)?.address;
      const hosts = ["localhost", "127.0.0.1", "::1", "[::1]", "::ffff:127.0.0.1"];
      const fromLocal = hosts.includes(peer ?? "") && hosts.includes(url.hostname);
      const trustedLocalProxy = process.env.CONSOLE_LOCAL_PROXY === "1" && hosts.includes(url.hostname);
      if (url.pathname === "/operator/session") {
        return operatorSession(req, url, fromLocal || trustedLocalProxy);
      }
      const protectedRoute = url.pathname === "/actions" || ["/clips/", "/media/", "/api/", "/member-photos/"].some(prefix => url.pathname.startsWith(prefix));
      if (protectedRoute && !isOperator(req)) return Response.json({ error: "Sign in to the operator console." }, { status: 401 });
      if (url.pathname.startsWith("/member-photos/")) return handleMemberPhotos(req, url);
      if (url.pathname.startsWith("/media/")) {
        const loopback = hosts.includes(process.env.CONSOLE_HOST ?? "127.0.0.1")
          && fromLocal;
        server.timeout(req, 0);
        return localMedia(req, url, loopback || trustedLocalProxy);
      }
      if (url.pathname.startsWith("/api/video-analysis/")) {
        if (!sameOrigin(req, url)) return new Response("Forbidden", { status: 403 });
        server.timeout(req, 0);
        const response = await handleVideoAnalysis(req, url);
        return response ?? new Response("Backend unavailable", { status: 502 });
      }
      if (Number(req.headers.get("content-length")) > MAX_CLIP_BYTES) {
        return new Response("Request too large", { status: 413 });
      }
      const apiResponse = await localApi(req, url);
      if (apiResponse) return apiResponse;
      if (req.method === "POST" && url.pathname.startsWith("/clips/")) {
        server.timeout(req, 0);
        const analysisEventId = clipEventId(url.pathname, "/analysis");
        if (analysisEventId) return handleAnalysisClipCopy(req, url, analysisEventId);
        return handleClipPost(req, url);
      }
      if ((req.method === "GET" || req.method === "HEAD") && url.pathname.startsWith("/clips/")) {
        const clipRes = await handleClipGet(req, url);
        if (clipRes) return clipRes;
      }
      if (req.method === "POST" && url.pathname === "/actions") {
        let body: { action?: unknown; args?: unknown };
        try {
          body = (await req.json()) as typeof body;
        } catch {
          return Response.json({ error: "invalid JSON body" }, { status: 400 });
        }
        const { status, body: out } = await dispatch(
          String(body?.action ?? ""),
          body?.args,
        );
        return Response.json(out, { status });
      }
      if (req.method !== "GET" && req.method !== "HEAD") {
        return new Response("Method not allowed", { status: 405 });
      }
      const file = serveStatic(decodeURIComponent(url.pathname));
      if (file && (await file.exists())) {
        return new Response(file);
      }
      return new Response(Bun.file(resolve(DIST_DIR, "index.html")));
    },
  });
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  if (/EADDRINUSE/i.test(message)) {
    console.error(`Port ${PORT} is already in use. Close the other console and try again.`);
  } else {
    console.error(`Could not start the console server: ${message}`);
  }
  process.exit(1);
}

console.log(`ALL Rack Operator Console running at http://localhost:${server.port}`);
console.log(`UI: ${DIST_DIR}`);
console.log("Console database: Postgres · operator_console");

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => { void supervisors.shutdown().finally(() => { server.stop(true); process.exit(0); }); });
}
