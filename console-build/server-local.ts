// Standalone local server for the ALL Rack Operator Console.
// Run from console-build:  bun server-local.ts
// UI: ../console-export/dist   DB: ../console-export/data/console.db

import { existsSync, mkdirSync, renameSync, unlinkSync } from "node:fs";
import { resolve, sep } from "node:path";
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { eq } from "drizzle-orm";
import { Actions } from "./server/src/actions";
import * as schema from "./server/src/schema";
import { clipsDir } from "./server/src/dbMaintenance";
import { isOperator, operatorSession } from "./server/src/operatorSession";
import { localMedia, MAX_SOURCE_BYTES } from "./server/src/localMedia";
import { localApi } from "../console-export/local-api.js";

const PORT = Number(process.env.CONSOLE_PORT ?? 8130);
const ROOT = import.meta.dir;
const EXPORT_DIR = existsSync(resolve(ROOT, "dist/index.html")) ? ROOT : resolve(ROOT, "../console-export");
const DIST_DIR = resolve(EXPORT_DIR, "dist");
const DATA_DIR = process.env.CONSOLE_DATA_DIR
  ? resolve(ROOT, process.env.CONSOLE_DATA_DIR)
  : resolve(EXPORT_DIR, "data");
const DB_PATH = resolve(DATA_DIR, "console.db");
const CLIPS_DIR = clipsDir(DATA_DIR);
const MAX_CLIP_BYTES = 80 * 1024 * 1024;

mkdirSync(DATA_DIR, { recursive: true });
mkdirSync(CLIPS_DIR, { recursive: true });
const sqlite = new Database(DB_PATH);
sqlite.exec(`
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY,
  grace_seconds INTEGER NOT NULL,
  hold_seconds INTEGER NOT NULL,
  rack_full INTEGER NOT NULL,
  confidence REAL NOT NULL,
  pts_plus INTEGER NOT NULL,
  pts_minus INTEGER NOT NULL,
  borrow_window_seconds INTEGER NOT NULL,
  digest_time TEXT NOT NULL,
  digest_email TEXT NOT NULL,
  scoring_mode TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  tier TEXT NOT NULL,
  color TEXT NOT NULL,
  pts INTEGER NOT NULL DEFAULT 0,
  returns INTEGER NOT NULL DEFAULT 0,
  missed INTEGER NOT NULL DEFAULT 0,
  recoveries INTEGER NOT NULL DEFAULT 0,
  rate REAL NOT NULL DEFAULT 0,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  member_since TEXT NOT NULL DEFAULT '',
  zone TEXT NOT NULL DEFAULT 'Dumbbell Rack Area',
  face_enrolled INTEGER NOT NULL DEFAULT 1,
  track_across INTEGER NOT NULL DEFAULT 1,
  scoring_enabled INTEGER NOT NULL DEFAULT 1,
  show_on_led INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  time_label TEXT NOT NULL,
  member_name TEXT NOT NULL,
  zone TEXT NOT NULL,
  equip TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  pts INTEGER NOT NULL,
  conf REAL NOT NULL,
  dur TEXT NOT NULL,
  img TEXT NOT NULL DEFAULT 'rack-closeup',
  clip TEXT NOT NULL DEFAULT '',
  clip_start REAL,
  clip_end REAL,
  source TEXT NOT NULL DEFAULT 'pipeline',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS daily_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date_label TEXT NOT NULL,
  events INTEGER NOT NULL,
  plus INTEGER NOT NULL,
  minus INTEGER NOT NULL,
  rate REAL NOT NULL,
  status TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS eval_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_name TEXT NOT NULL,
  video_name TEXT NOT NULL DEFAULT '',
  rack_full INTEGER NOT NULL,
  hold_seconds INTEGER NOT NULL,
  grace_seconds INTEGER NOT NULL,
  sample_count INTEGER NOT NULL,
  duration_sec REAL NOT NULL,
  raw_transitions INTEGER NOT NULL,
  held_transitions INTEGER NOT NULL,
  suppressed INTEGER NOT NULL,
  clamped INTEGER NOT NULL,
  scored_plus INTEGER NOT NULL,
  scored_minus INTEGER NOT NULL,
  inconclusive INTEGER NOT NULL,
  pending INTEGER NOT NULL,
  net_points INTEGER NOT NULL,
  events_json TEXT NOT NULL,
  pushed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS live_event_batches (
  request_id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  ids_json TEXT NOT NULL
);
`);

function migrateEventsClipColumns() {
  const cols = sqlite.prepare("PRAGMA table_info(events)").all() as { name: string }[];
  const names = new Set(cols.map((c) => c.name));
  if (!names.has("verified_member_id")) sqlite.exec(`ALTER TABLE events ADD COLUMN verified_member_id INTEGER`);
  if (!names.has("clip")) sqlite.exec(`ALTER TABLE events ADD COLUMN clip TEXT NOT NULL DEFAULT ''`);
  if (!names.has("clip_start")) sqlite.exec(`ALTER TABLE events ADD COLUMN clip_start REAL`);
  if (!names.has("clip_end")) sqlite.exec(`ALTER TABLE events ADD COLUMN clip_end REAL`);
}
migrateEventsClipColumns();

function migrateEvalRunKeys() {
  const cols = sqlite.prepare("PRAGMA table_info(eval_runs)").all() as { name: string }[];
  const names = new Set(cols.map((c) => c.name));
  if (!names.has("run_key")) sqlite.exec(`ALTER TABLE eval_runs ADD COLUMN run_key TEXT`);
  sqlite.exec(`CREATE UNIQUE INDEX IF NOT EXISTS eval_runs_run_key ON eval_runs(run_key) WHERE run_key IS NOT NULL`);
}
migrateEvalRunKeys();

sqlite.exec(`
  CREATE INDEX IF NOT EXISTS events_recent ON events (created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS live_event_batches_payload ON live_event_batches (payload);
  CREATE INDEX IF NOT EXISTS events_status_recent ON events (status, created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS events_type_recent ON events (type, created_at DESC, id DESC);
  UPDATE settings SET grace_seconds = 300 WHERE grace_seconds = 120;
`);

const db = drizzle(sqlite);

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

async function handleClipPost(req: Request, url: URL): Promise<Response> {
  const id = clipEventId(url.pathname, "");
  if (!id) return Response.json({ error: "invalid clip path" }, { status: 400 });
  if (!sameOrigin(req, url)) return new Response("Forbidden", { status: 403 });
  const event = db.select({ id: schema.events.id }).from(schema.events).where(eq(schema.events.id, id)).get();
  if (!event) return Response.json({ error: "event not found" }, { status: 404 });
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > MAX_CLIP_BYTES) return Response.json({ error: "clip too large" }, { status: 413 });
  let buf: ArrayBuffer;
  try {
    buf = await req.arrayBuffer();
  } catch {
    return Response.json({ error: "video upload interrupted" }, { status: 400 });
  }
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
    db.update(schema.events).set({ clip: fname }).where(eq(schema.events.id, id)).run();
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
  const event = db.select({ clip: schema.events.clip }).from(schema.events).where(eq(schema.events.id, id)).get();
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
      const protectedRoute = url.pathname === "/actions" || ["/clips/", "/media/", "/api/"].some(prefix => url.pathname.startsWith(prefix));
      if (protectedRoute && !isOperator(req)) return Response.json({ error: "Sign in to the operator console." }, { status: 401 });
      if (url.pathname.startsWith("/media/")) {
        const loopback = hosts.includes(process.env.CONSOLE_HOST ?? "127.0.0.1")
          && fromLocal;
        server.timeout(req, 0);
        return localMedia(req, url, loopback || trustedLocalProxy);
      }
      if (url.pathname.startsWith("/api/video-analysis/")) {
        if (!(fromLocal || trustedLocalProxy) || !sameOrigin(req, url)) return new Response("Forbidden", { status: 403 });
        server.timeout(req, 0);
        return (await localApi(req, url)) ?? new Response("Backend unavailable", { status: 502 });
      }
      if (Number(req.headers.get("content-length")) > MAX_CLIP_BYTES) {
        return new Response("Request too large", { status: 413 });
      }
      const apiResponse = await localApi(req, url);
      if (apiResponse) return apiResponse;
      if (req.method === "POST" && url.pathname.startsWith("/clips/")) {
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
console.log(`Console data: ${DB_PATH}`);
