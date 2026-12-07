// ONNX Runtime Web loader + YOLO detection for the Live Model Lab.
//
// The runtime is ONNX Runtime Web 1.20.1, but no part of it is
// fetched from a CDN or any third-party host: the API script, the
// Emscripten glue module and the WASM backend binary all ship with
// the console as same-origin data assets (see ortAssets.ts) and are
// loaded from in-memory bytes by loadOrt below. The first design
// loaded the runtime from a CDN and pointed wasmPaths back at that
// CDN; in the operator's browser the small API script arrived but
// the backend fetch failed, and every session creation died with
// "no available backend found. ERR: [wasm] TypeError: Failed to
// fetch" — for the rack model and the ReID model alike — even
// though the weights had downloaded fine. The second design staged
// the backend binary behind a blob: URL (wasmPaths.wasm) and let
// the glue fetch it from memory; that worked in a plain browser
// but not inside the Muse shell, whose Content Security Policy
// for the console frame allows no blob: in connect-src — the
// glue's fetch died with "Connecting to 'blob:null/…' violates the
// following Content Security Policy directive: connect-src …" and
// the page stayed on "Rack model not loaded". The current design
// therefore hands the backend bytes to the runtime directly
// (env.wasm.wasmBinary) so the glue instantiates from memory and
// never fetches anything at all; see patchGlueBinaryResolution for
// the one glue adjustment that makes that path usable.
//
// Inference itself runs in ONNX Runtime's proxy worker
// (env.wasm.proxy, set in loadOrt below) WHERE THE ENVIRONMENT
// ALLOWS IT: session.run() then executes off the page's main
// thread. Before this, every run blocked the main thread for the
// seconds a 640×640 pass through the ~80 MB rack model takes on
// a typical CPU — the console froze between frames, the video
// view updated in multi-second jumps and even the Stop button
// stopped responding, which is exactly the "output is very
// laggy" the operator reported. The proxy worker is spawned from
// the API script's own blob URL (the runtime reads
// document.currentScript.src — verified in the bundled
// ort-api.bin: `new Worker(t ?? R, {name: "ort-wasm-proxy-worker"})`
// with R = document.currentScript.src), so that URL is
// deliberately kept alive for the page's lifetime, and the worker
// initialises its backend from the same in-memory env (patched
// glue blob URL + wasmBinary) — still no fetch anywhere.
//
// THE SANDBOX GATE (the "model didn't run this time" fix): inside
// the Muse shell the console frame is sandboxed with an opaque
// origin (location.origin === "null"; the operator's own console
// log shows the frame's blob URLs as blob:null/…). A worker
// spawned from an opaque-origin blob URL never initialises its
// backend there — session creation through the proxy stalls
// indefinitely, and the lab sat on "Loading…" / never ran, even
// though the identical build worked in a plain browser tab (and
// in the audit's capture browser, which is also a plain context).
// The main-thread path, by contrast, is proven in the operator's
// real browser: it is the configuration that produced output
// (laggy, but working) before the proxy was introduced. So
// loadOrt enables the proxy ONLY when the frame has a real
// origin; in the sandboxed shell it goes straight to main-thread
// sessions — no worker attempt, no stall. Where the proxy IS
// enabled, createSession still detects a failed or stalled
// worker start, switches the proxy off and creates the session
// on the main thread — the pre-fix behaviour, kept as a safety
// net, never a dead end.
// THE FETCH GUARD (the "still not loading" fix, after the
// numThreads pin): the operator's console on the CURRENT build
// still showed a fetch of a blob:null URL refused by the shell
// frame's CSP ("Fetch API cannot load blob:null/… Refused to
// connect because it violates the document's Content Security
// Policy directive: connect-src …", via the shell's tunnelFetch).
// Byte-level audit of the pinned bundles leaves exactly two
// fetch(blob:) call sites in the runtime: qt(), the fetch-to-blob
// staging helper, reached from Xt (backend init) when its
// same-origin check fails, and from Jt (the proxy-worker loader,
// which fetches the API script's own URL, document.currentScript
// .src). Every other load is proven fine in the operator's
// browser — the classic script tag, the glue's module import and
// its (numThreads-1 = 0) pthread pool all worked in the build
// that produced the laggy run — and the glue's own wasm fetches
// (Pa/Ra) short-circuit on wasmBinary. Rather than trust that
// the configuration gates around qt can never be re-entered
// (they are read at three different layers, and one misread
// value is all it takes), loadOrt now installs a fetch guard
// BEFORE the runtime loads: fetches addressed to the exact blob
// URLs this loader mints, and any fetch of the backend binary by
// filename, are answered from the bytes already in memory —
// every byte qt can ask for is a byte this loader already holds.
// All other fetches pass through to the original fetch
// untouched, so the console's action calls and asset downloads
// are unaffected. If no staging path ever fires, the guard
// never fires either; it costs one string comparison per fetch.
// (The runtime also cannot be compiled into the console's JS bundle:
// the platform's closed-bundle build rejects the eval() calls in
// the runtime's Emscripten code, and it allows exactly one JS file
// in the client output — hence data assets + blob URLs.)
// Model weights are NEVER fetched from a third-party model zoo:
// the rack model is the operator's own cam04cctv-v1.onnx and the ReID
// model is their yolo26n-reid.onnx, both bundled with the console as
// same-origin assets and auto-loaded when the Evaluation page opens,
// then cached in IndexedDB so the download happens once. The rack
// weights ship as 8 MB parts (see modelParts.ts): the console's serving
// route drops the single ~78 MB response mid-transfer, while ~10 MB
// responses arrive intact. A hand-picked file can replace a model for
// one session only (optional fallback). Loopback consoles may send model
// tensors to the native service on this device. Remote consoles retain
// browser inference; uploaded videos are not sent to the inference service.

import { nativeProvider } from "./nativeOrt";
import type { Det } from "./pipeline";
import { assetUrl } from "../assetUrl";
import { ORT_API_URL, ORT_GLUE_URL, ORT_WASM_PART_URLS, ORT_WASM_TOTAL_BYTES } from "./ortAssets";

declare global {
  interface Window {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ort?: any;
  }
}

// Cache keys carry a version stamp: IndexedDB survives artifact
// rebuilds, so bytes cached by an earlier BROKEN build (e.g. an
// error page stored as "weights" before the bundled-asset routes
// were fixed) would otherwise be served forever and both models
// would fail identically on every visit. Bumping the stamp orphans
// those entries; the loaders also validate lengths (and the WASM
// magic bytes) and fall through to a fresh download whenever a
// cached copy will not open.
export const CACHE_STAMP = "v3";
const ORT_WASM_CACHE_KEY = `ort-wasm-simd-threaded-1.20.1::${CACHE_STAMP}`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let ortPromise: Promise<any> | null = null;

// ---------- Fetch guard: blob URLs are served from memory ----------
//
// See "THE FETCH GUARD" in the header comment. `serveFromMemory`
// records the bytes behind each blob URL loadOrt mints (plus the
// backend binary under a sentinel key); the wrapped window.fetch
// answers requests for exactly those URLs — and for the backend
// binary under its bare filename, the form the glue uses when it
// resolves the name itself — with a synthetic Response, and
// passes everything else through to the original fetch.
const WASM_SERVE_KEY = "::ort-wasm-binary::";
const serveFromMemory = new Map<string, { body: Blob; type: string }>();
let fetchGuardInstalled = false;

function rememberBytes(key: string, body: Blob, type: string): void {
  serveFromMemory.set(key, { body, type });
}

function installFetchGuard(): void {
  if (fetchGuardInstalled || typeof window === "undefined" || typeof window.fetch !== "function") return;
  fetchGuardInstalled = true;
  const originalFetch = window.fetch.bind(window);
  const guardedFetch = ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const hit = serveFromMemory.get(url)
      ?? (url === "ort-wasm-simd-threaded.wasm" || url.endsWith("/ort-wasm-simd-threaded.wasm")
        ? serveFromMemory.get(WASM_SERVE_KEY)
        : undefined);
    if (hit) {
      return Promise.resolve(new Response(hit.body, {
        status: 200,
        headers: { "Content-Type": hit.type },
      }));
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  // window.fetch's type carries more than the call signature
  // (preconnect); keep the original's so the wrapped fetch is a
  // drop-in replacement.
  if (typeof originalFetch.preconnect === "function") {
    guardedFetch.preconnect = originalFetch.preconnect.bind(originalFetch);
  }
  window.fetch = guardedFetch;
}

function loadScriptFromBlob(blobUrl: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = blobUrl;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { s.remove(); reject(new Error("the bundled ONNX Runtime script could not be executed.")); };
    document.head.appendChild(s);
  });
}

/**
 * The one expression in the bundled glue that makes in-memory
 * instantiation impossible, verbatim (ort-glue.bin is the pinned
 * onnxruntime-web 1.20.1 file, md5 f5f6d7a8fb2f9f4b6af76a5006ff8134):
 * during module initialisation the glue resolves its backend binary
 * as
 *   Na ||= Module.locateFile ? <locateFile result>
 *        : (new URL("ort-wasm-simd-threaded.wasm", import.meta.url)).href
 * and ORT's factory installs locateFile only when wasmBinary is NOT
 * set — so with wasmBinary set, the fallback runs and throws
 * "Invalid URL": the glue was imported from a blob:null/… URL (the
 * console frame's origin is opaque), which cannot be a base URL.
 * The resolution runs even though the resolved name is never used
 * once wasmBinary is present (the glue's binary loader short-
 * circuits on the in-memory bytes before touching any URL), so
 * replacing the expression with the bare filename string is
 * behaviour-identical — except that nothing throws and nothing is
 * ever fetched. Returns null when the anchor is absent (bytes other
 * than the pinned ones), so the caller can fall back to the older
 * blob-URL staging instead of breaking the lab outright.
 */
const GLUE_BINARY_URL_EXPR = '(new URL("ort-wasm-simd-threaded.wasm",import.meta.url)).href';

function patchGlueBinaryResolution(glueText: string): string | null {
  if (!glueText.includes(GLUE_BINARY_URL_EXPR)) return null;
  return glueText.replace(GLUE_BINARY_URL_EXPR, '"ort-wasm-simd-threaded.wasm"');
}

/**
 * Returns the ONNX Runtime namespace with the WASM backend ready to
 * initialise without any network fetch of its own:
 *  1. the API script (ort-api.bin) is fetched from the console's own
 *     asset route and executed from a text/javascript blob URL
 *     (a <script> load — not a fetch, so the shell's connect-src
 *     policy does not apply to it),
 *  2. the glue module (ort-glue.bin, with the binary-resolution
 *     expression patched per patchGlueBinaryResolution) is staged
 *     behind a second blob URL, handed to the runtime as
 *     env.wasm.wasmPaths.mjs — the URL its first session creation
 *     dynamic-imports (again a module load, not a fetch; with
 *     numThreads pinned to 1 the factory takes the direct-import
 *     path and never fetches the glue either),
 *  3. the backend binary is reassembled from its bundled parts (or
 *     read from the IndexedDB cache) and handed over in memory as
 *     env.wasm.wasmBinary, so the glue instantiates it directly —
 *     no blob: fetch, which is what the Muse shell's CSP blocked
 *     ("Refused to connect because it violates the document's
 *     Content Security Policy" on blob:null/…).
 * Everything arrives over the console's own asset route, the same
 * one that delivers the model weights. If the glue bytes ever stop
 * matching the pinned anchor, loadOrt falls back to staging the
 * binary behind a wasmPaths.wasm blob URL for the glue to fetch —
 * the pre-CSP behaviour, kept only as a safety net.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function loadOrt(): Promise<any> {
  if (window.ort && ortPromise) return ortPromise;
  if (!ortPromise) {
    ortPromise = (async () => {
      // First, before any runtime code can run: the fetch guard
      // that answers the runtime's blob-URL staging fetches from
      // memory (see the header comment). Registrations follow as
      // each blob URL is minted below.
      installFetchGuard();
      if (!window.ort) {
        const apiBuf = await fetchPartWithRetry(ORT_API_URL);
        const apiBlob = new Blob([apiBuf], { type: "text/javascript" });
        const apiUrl = URL.createObjectURL(apiBlob);
        rememberBytes(apiUrl, apiBlob, "text/javascript");
        // NOT revoked on purpose: the runtime captured this URL as
        // document.currentScript.src while the script executed, and
        // the proxy worker is later spawned from exactly that URL.
        // Revoking it (as the pre-proxy loader did) would leave the
        // worker with a dead script source.
        await loadScriptFromBlob(apiUrl);
      }
      const ort = window.ort;
      if (!ort) throw new Error("ONNX Runtime script loaded but window.ort is missing.");
      let buf = await cacheGet(ORT_WASM_CACHE_KEY);
      if (!buf || buf.byteLength !== ORT_WASM_TOTAL_BYTES || !isWasmBinary(buf)) {
        // Missing, truncated, or not actually a WASM binary (a stale
        // cache entry from an earlier broken build can hold an HTML
        // error page of any length) — download fresh and re-cache.
        buf = await fetchInParts(ORT_WASM_PART_URLS, ORT_WASM_TOTAL_BYTES, () => {});
        if (!isWasmBinary(buf)) {
          throw new Error("The bundled ONNX Runtime backend that was downloaded is not a valid WASM binary — the console's asset route returned the wrong content. Press Reload to try again.");
        }
        await cachePut(ORT_WASM_CACHE_KEY, buf);
      }
      // The backend binary is now in memory under its sentinel
      // key: if anything ever fetches it by filename (the glue's
      // own resolution, in any of its forms), the guard serves
      // these bytes instead of the network.
      rememberBytes(WASM_SERVE_KEY, new Blob([buf], { type: "application/wasm" }), "application/wasm");
      const glueBuf = await fetchPartWithRetry(ORT_GLUE_URL);
      const glueText = new TextDecoder().decode(glueBuf);
      const patchedGlue = patchGlueBinaryResolution(glueText);
      const glueBlob = new Blob([patchedGlue ?? glueText], { type: "text/javascript" });
      const glueUrl = URL.createObjectURL(glueBlob);
      rememberBytes(glueUrl, glueBlob, "text/javascript");
      try {
        if (patchedGlue !== null) {
          // In-memory backend: the factory passes wasmBinary into
          // the glue module arg, the glue's binary loader returns
          // those bytes without any fetch, and the patched binary-
          // name resolution never touches the blob: import.meta.url.
          // wasmPaths carries only the glue module URL — no wasm
          // entry, so nothing anywhere is pointed at a blob: URL
          // for fetching.
          ort.env.wasm.wasmPaths = { mjs: glueUrl };
          ort.env.wasm.wasmBinary = buf;
        } else {
          // Safety net for glue bytes that no longer match the
          // pinned anchor: the previous staging (binary behind a
          // blob URL, located via locateFile, fetched by the glue).
          // Works in a plain browser; inside the Muse shell the
          // fetch is CSP-blocked, which is why it is not the plan.
          const wasmBlob = new Blob([buf], { type: "application/wasm" });
          const wasmUrl = URL.createObjectURL(wasmBlob);
          rememberBytes(wasmUrl, wasmBlob, "application/wasm");
          ort.env.wasm.wasmPaths = { mjs: glueUrl, wasm: wasmUrl };
        }
        // Single-threaded WASM, unconditionally — do NOT raise
        // this where crossOriginIsolated allows it. Threaded mode
        // is what kept the models from loading in the operator's
        // browser while every audit passed: with numThreads > 1
        // the backend factory first FETCHES the glue module
        // (its fetch-to-blob staging path), and the glue then
        // spawns its pthread workers as module workers from its
        // own blob URL — verbatim in ort-glue.bin:
        //   new Worker(new URL(import.meta.url),
        //     { type: "module", name: "em-pthread" })
        // Both are fetches of blob:null/… URLs, and in the Muse
        // shell those are refused (the operator's console:
        // "Fetch API cannot load blob:null/… Refused to connect
        // because it violates the document's Content Security
        // Policy"), so backend initialisation itself rejected
        // with "no available backend found. ERR: [wasm]
        // TypeError: Failed to fetch" — for the rack model and
        // the ReID model alike, before any weights were even
        // handed over, while non-isolated test browsers (audits
        // included) silently stayed single-threaded and loaded
        // fine. The operator's frame IS cross-origin isolated,
        // so the old "upgrade where allowed" line took the fatal
        // path on exactly the machine that matters. With
        // numThreads pinned to 1 the factory takes the direct
        // dynamic-import path for the glue, the glue instantiates
        // the in-memory wasmBinary, and nothing in backend init
        // fetches or spawns anything — the configuration that
        // demonstrably ran in the operator's browser before the
        // threading upgrade. Per-frame inference is slower than
        // threaded would be; a model that loads beats one that
        // doesn't.
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.simd = true;
        // Run inference in the runtime's proxy worker so a
        // multi-second session.run() never blocks the console's
        // main thread — but ONLY where the worker can actually
        // start. Inside the Muse shell this frame is sandboxed
        // with an opaque origin (its blob URLs are blob:null/…)
        // and the worker, spawned from this frame's blob:null
        // script URL, never initialises there: session creation
        // stalls and the model never runs (the operator's report
        // after the proxy was introduced; the main-thread build
        // before it demonstrably ran in the same browser). The
        // proxy's loader (Jt in the API bundle) also fetches the
        // script URL whenever its same-origin check fails — one
        // of the two blob fetches the fetch guard now answers
        // from memory — but the worker itself remains the wrong
        // tool in this frame, so the gate is strict: the proxy
        // engages only in a frame served over a real http(s)
        // origin. Anything else (opaque "null", file:, any
        // non-web scheme) goes straight to main-thread sessions
        // — the proven path, with no stall to fall back from.
        // proxyFellBack is set so inferenceMode() reports
        // "main-thread" honestly from the start. In a plain
        // browser tab the proxy engages, and createSession still
        // falls back to the main thread if the worker fails or
        // stalls there.
        const frameOrigin = typeof location !== "undefined" ? location.origin : "";
        const realWebOrigin = frameOrigin.startsWith("http");
        ort.env.wasm.proxy = realWebOrigin;
        if (!realWebOrigin) proxyFellBack = true;
      } catch { /* defaults are fine */ }
      return ort;
    })();
    // A failed attempt must not poison later ones: the Reload buttons
    // call loadOrt again and expect a fresh try.
    ortPromise.catch(() => { ortPromise = null; });
  }
  return ortPromise;
}

// ---------- IndexedDB model cache (download once, then cached) ----------
const DB_NAME = "allrack-models";
const STORE = "weights";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
  });
}

export async function cacheGet(key: string): Promise<ArrayBuffer | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve((req.result as ArrayBuffer | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch { return null; }
}

export async function cachePut(key: string, buf: ArrayBuffer): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(buf, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch { /* cache is best-effort */ }
}

export async function fetchWithProgress(url: string, onProgress: (pct: number | null) => void): Promise<ArrayBuffer> {
  const res = await fetch(assetUrl(url));
  if (!res.ok) throw new Error(`Model download failed (HTTP ${res.status}) for ${url}.`);
  const total = Number(res.headers.get("content-length") ?? 0);
  if (!res.body) { const buf = await res.arrayBuffer(); onProgress(100); return buf; }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) { chunks.push(value); got += value.length; onProgress(total > 0 ? Math.round((got / total) * 100) : null); }
  }
  const out = new Uint8Array(got);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out.buffer as ArrayBuffer;
}

/** True when the buffer starts with the WASM magic number (\0asm). */
function isWasmBinary(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 4) return false;
  const b = new Uint8Array(buf, 0, 4);
  return b[0] === 0x00 && b[1] === 0x61 && b[2] === 0x73 && b[3] === 0x6d;
}

async function fetchPartWithRetry(url: string): Promise<ArrayBuffer> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(assetUrl(url));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.arrayBuffer();
    } catch (e) {
      lastErr = e;
      if (attempt < 3) await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  throw new Error(`A model part could not be downloaded (${lastErr instanceof Error ? lastErr.message : "network error"}) for ${url}.`);
}

/**
 * Downloads a model shipped as ordered parts and reassembles it.
 * Used for the ~78 MB rack weights: the console's serving route drops
 * the single large response mid-transfer, so the file is fetched as
 * ~8 MB parts (each retried) and concatenated back into the exact
 * original bytes. Progress is reported against `totalBytes`.
 */
export async function fetchInParts(urls: string[], totalBytes: number, onProgress: (pct: number | null) => void): Promise<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  let got = 0;
  for (const url of urls) {
    const buf = await fetchPartWithRetry(url);
    const u8 = new Uint8Array(buf);
    parts.push(u8);
    got += u8.length;
    onProgress(totalBytes > 0 ? Math.round((got / totalBytes) * 100) : null);
  }
  if (totalBytes > 0 && got !== totalBytes) {
    throw new Error(`Model download was incomplete: received ${got} of ${totalBytes} bytes. Press Reload to try again.`);
  }
  const out = new Uint8Array(got);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out.buffer as ArrayBuffer;
}

// ---------- Session creation (proxy worker first, local fallback) ----------
//
// Sessions are created through the runtime's proxy worker when
// possible (env.wasm.proxy was set in loadOrt): session.run() then
// executes in a background worker and the console's main thread —
// video painting, the progress bar, the Stop button — never blocks
// on a multi-second frame. If the worker cannot start in this
// browser (a stricter CSP can refuse Worker construction even
// though blob: script loads are allowed), the first creation fails
// or stalls; the catch below then turns the proxy off for the rest
// of the page's life and retries on the main thread, which is the
// behaviour the lab had before — slower to respond, never broken.
// Creations are serialised through a chain so the two auto-loaded
// models cannot race the one-time worker start-up.
let proxyProven = false;
let proxyFellBack = false;
let createChain: Promise<unknown> = Promise.resolve();
const PROXY_CREATE_TIMEOUT_MS = 45_000;

/**
 * Which execution mode inference is actually running in, so the
 * UI can say so honestly instead of promising the worker
 * unconditionally: "worker" once a proxy session creation has
 * succeeded, "main-thread" when sessions are being created on
 * the main thread — either because a proxy creation fell back,
 * or because loadOrt gated the proxy off in this sandboxed
 * frame (it sets proxyFellBack up front) — and "pending" before
 * the first session exists in an environment where the proxy
 * is still expected to engage.
 */
const tryNative = nativeProvider();
const sessionModes = new Set<{ native: boolean }>();

export function inferenceMode(): "native" | "mixed" | "worker" | "main-thread" | "pending" {
  const modes = [...sessionModes];
  if (modes.some((m) => m.native)) return modes.some((m) => !m.native) ? "mixed" : "native";
  if (proxyProven) return "worker";
  if (proxyFellBack) return "main-thread";
  return "pending";
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function createSessionInner(ort: any, buf: ArrayBuffer, options: Record<string, unknown>): Promise<any> {
  const opts = { executionProviders: ["wasm"], ...options };
  if (!ort.env?.wasm?.proxy || proxyProven) {
    return ort.InferenceSession.create(buf, opts);
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const createPromise = ort.InferenceSession.create(buf, opts) as Promise<any>;
    // If the race below times out, this promise may reject later
    // with nobody listening — swallow that copy so it cannot
    // surface as an unhandled rejection; the race decides.
    createPromise.catch(() => {});
    const session = await Promise.race([
      createPromise,
      new Promise((_, reject) => setTimeout(
        () => reject(new Error("the background inference worker did not start in time")),
        PROXY_CREATE_TIMEOUT_MS,
      )),
    ]);
    proxyProven = true;
    return session;
  } catch {
    proxyFellBack = true;
    try { ort.env.wasm.proxy = false; } catch { /* env is best-effort */ }
    return ort.InferenceSession.create(buf, opts);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createSession(ort: any, buf: ArrayBuffer, options: Record<string, unknown>): Promise<any> {
  const run = async () => {
    const mode = { native: true };
    const fallback = () => createSessionInner(ort, buf, options);
    const native = await tryNative(ort, buf, fallback, () => { mode.native = false; });
    const session = native ?? await fallback();
    mode.native = !!native;
    sessionModes.add(mode);
    const release = session.release.bind(session);
    session.release = async () => { sessionModes.delete(mode); await release(); };
    return session;
  };
  const p = createChain.then(run, run);
  createChain = p.catch(() => {});
  return p;
}

// ---------- YOLO session wrapper ----------

export interface YoloModel {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  session: any;
  inputName: string;
  inputSize: number; // square letterbox size the export expects
  classes: string[];
  sourceLabel: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function createYoloSession(ort: any, buf: ArrayBuffer, classes: string[], sourceLabel: string): Promise<YoloModel> {
  const session = await createSession(ort, buf, {
    graphOptimizationLevel: "all",
  });
  const inputName = (session.inputNames as string[])[0] ?? "images";
  let inputSize = 640;
  try {
    const meta = session.inputMetadata?.[0] ?? session.handler?.inputMetadata?.[0];
    const shape = meta?.shape as Array<number | string> | undefined;
    const h = shape?.[2];
    if (typeof h === "number" && h >= 320 && h <= 1280) inputSize = h;
  } catch { /* keep 640 default */ }
  return { session, inputName, inputSize, classes, sourceLabel };
}

interface Letterbox { scale: number; padX: number; padY: number; size: number }

function letterboxParams(srcW: number, srcH: number, size: number): Letterbox {
  const scale = Math.min(size / srcW, size / srcH);
  const nw = Math.round(srcW * scale);
  const nh = Math.round(srcH * scale);
  return { scale, padX: (size - nw) / 2, padY: (size - nh) / 2, size };
}

// One scratch canvas reused for every preprocess call — a run
// samples hundreds of frames, and allocating a fresh 640×640
// canvas (plus its backing store) per frame is pure GC churn on
// the low-power CPUs this console runs on.
let prepCanvas: HTMLCanvasElement | null = null;

/** Draws `source` letterboxed into a CHW float tensor for the model. */
export function preprocess(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ort: any,
  source: HTMLCanvasElement,
  model: YoloModel,
): { tensor: unknown; lb: Letterbox } {
  const size = model.inputSize;
  const lb = letterboxParams(source.width, source.height, size);
  if (!prepCanvas || prepCanvas.width !== size || prepCanvas.height !== size) {
    prepCanvas = document.createElement("canvas");
    prepCanvas.width = size;
    prepCanvas.height = size;
  }
  const c = prepCanvas;
  const g = c.getContext("2d");
  if (!g) throw new Error("Canvas 2D context unavailable for preprocessing.");
  g.fillStyle = "rgb(114,114,114)";
  g.fillRect(0, 0, size, size);
  const nw = Math.round(source.width * lb.scale);
  const nh = Math.round(source.height * lb.scale);
  g.drawImage(source, lb.padX, lb.padY, nw, nh);
  const img = g.getImageData(0, 0, size, size).data;
  const data = new Float32Array(3 * size * size);
  const plane = size * size;
  for (let i = 0; i < plane; i++) {
    data[i] = (img[i * 4] ?? 0) / 255;
    data[plane + i] = (img[i * 4 + 1] ?? 0) / 255;
    data[2 * plane + i] = (img[i * 4 + 2] ?? 0) / 255;
  }
  const tensor = new ort.Tensor("float32", data, [1, 3, size, size]);
  return { tensor, lb };
}

function iouBoxes(a: Det, b: Det): number {
  const x0 = Math.max(a.x0, b.x0);
  const y0 = Math.max(a.y0, b.y0);
  const x1 = Math.min(a.x1, b.x1);
  const y1 = Math.min(a.y1, b.y1);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  const aa = Math.max(0, a.x1 - a.x0) * Math.max(0, a.y1 - a.y0);
  const bb = Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
  const u = aa + bb - inter;
  return u > 0 ? inter / u : 0;
}

export function nms(dets: Det[], iouThresh = 0.45): Det[] {
  const sorted = [...dets].sort((a, b) => b.conf - a.conf);
  const kept: Det[] = [];
  for (const d of sorted) {
    if (kept.some((k) => k.cls === d.cls && iouBoxes(k, d) > iouThresh)) continue;
    kept.push(d);
  }
  return kept;
}

/**
 * Decodes an Ultralytics YOLO ONNX output ([1, 4+nc, N] or [1, N, 4+nc])
 * into native-frame boxes. Handles both layouts.
 */
export function decodeYolo(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  out: any,
  model: YoloModel,
  lb: Letterbox,
  srcW: number,
  srcH: number,
  confThresh: number,
  wanted: Set<string> | null,
): Det[] {
  const dims = out.dims as number[];
  const data = out.data as Float32Array;
  const nc = model.classes.length;
  const channels = 4 + nc;
  let numAnchors = 0;
  let transposed = false; // true when layout is [1, N, C]
  if (dims.length === 3) {
    if (dims[1] === channels) { numAnchors = dims[2] ?? 0; transposed = false; }
    else if (dims[2] === channels) { numAnchors = dims[1] ?? 0; transposed = true; }
    else if ((dims[1] ?? 0) < (dims[2] ?? 0)) { numAnchors = dims[2] ?? 0; transposed = false; }
    else { numAnchors = dims[1] ?? 0; transposed = true; }
  }
  if (!numAnchors) return [];
  const at = (ch: number, i: number): number => {
    const idx = transposed ? i * channels + ch : ch * numAnchors + i;
    return data[idx] ?? 0;
  };
  const dets: Det[] = [];
  for (let i = 0; i < numAnchors; i++) {
    let bestCls = -1;
    let bestScore = 0;
    for (let k = 0; k < nc; k++) {
      const s = at(4 + k, i);
      if (s > bestScore) { bestScore = s; bestCls = k; }
    }
    if (bestCls < 0 || bestScore < confThresh) continue;
    const cls = model.classes[bestCls] ?? "unknown";
    if (wanted && !wanted.has(cls)) continue;
    const cx = at(0, i);
    const cy = at(1, i);
    const w = at(2, i);
    const h = at(3, i);
    // Model coords -> letterbox -> source frame coords.
    const x0 = (cx - w / 2 - lb.padX) / lb.scale;
    const y0 = (cy - h / 2 - lb.padY) / lb.scale;
    const x1 = (cx + w / 2 - lb.padX) / lb.scale;
    const y1 = (cy + h / 2 - lb.padY) / lb.scale;
    dets.push({
      x0: Math.max(0, Math.min(srcW, x0)),
      y0: Math.max(0, Math.min(srcH, y0)),
      x1: Math.max(0, Math.min(srcW, x1)),
      y1: Math.max(0, Math.min(srcH, y1)),
      conf: bestScore,
      cls,
    });
  }
  return nms(dets);
}

/**
 * Runs a session on a tensor built earlier by preprocess() and decodes
 * the output. Split out from runYolo so the Evaluation run loop can
 * OVERLAP work: it preprocesses frame i+1 (seek + capture + tensor
 * build, all main-thread) while frame i's inference is still executing
 * in the background worker. Before this split the loop was strictly
 * serial — seek, capture, preprocess, infer, repeat — so the seek and
 * preprocess time (which on the operator's multi-GB MKV files can be a
 * second or more per frame) stacked on top of the inference time of
 * every single frame, and the run crawled at the sum of both. The
 * detections produced are identical either way: same tensor, same
 * session call, same decode.
 */
export async function runYoloPrepared(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ort: any,
  model: YoloModel,
  prepared: { tensor: unknown; lb: Letterbox },
  srcW: number,
  srcH: number,
  confThresh: number,
  wanted: Set<string> | null,
): Promise<Det[]> {
  const feeds: Record<string, unknown> = { [model.inputName]: prepared.tensor };
  const results = await model.session.run(feeds);
  const outName = (model.session.outputNames as string[])[0];
  const out = outName ? results[outName] : Object.values(results)[0];
  if (!out) return [];
  return decodeYolo(out, model, prepared.lb, srcW, srcH, confThresh, wanted);
}

export async function runYolo(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ort: any,
  model: YoloModel,
  frameCanvas: HTMLCanvasElement,
  confThresh: number,
  wanted: Set<string> | null,
): Promise<Det[]> {
  const prepared = preprocess(ort, frameCanvas, model);
  return runYoloPrepared(ort, model, prepared, frameCanvas.width, frameCanvas.height, confThresh, wanted);
}

// ---------- ReID embeddings (optional) ----------

export interface ReidModel {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  session: any;
  inputName: string;
  width: number;
  height: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function createReidSession(ort: any, buf: ArrayBuffer): Promise<ReidModel> {
  const session = await createSession(ort, buf, {});
  const inputName = (session.inputNames as string[])[0] ?? "input";
  let width = 128;
  let height = 256;
  try {
    const meta = session.inputMetadata?.[0];
    const shape = meta?.shape as Array<number | string> | undefined;
    if (typeof shape?.[3] === "number") width = shape[3];
    if (typeof shape?.[2] === "number") height = shape[2];
  } catch { /* OSNet defaults */ }
  return { session, inputName, width, height };
}

/** Extracts an L2-normalised embedding for one person crop. */
export async function reidEmbedding(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ort: any,
  model: ReidModel,
  frameCanvas: HTMLCanvasElement,
  box: [number, number, number, number],
): Promise<Float32Array | null> {
  try {
    const [x0, y0, x1, y1] = box;
    const cw = Math.max(2, Math.round(x1 - x0));
    const ch = Math.max(2, Math.round(y1 - y0));
    const crop = document.createElement("canvas");
    crop.width = model.width;
    crop.height = model.height;
    const g = crop.getContext("2d");
    if (!g) return null;
    g.drawImage(frameCanvas, x0, y0, cw, ch, 0, 0, model.width, model.height);
    const img = g.getImageData(0, 0, model.width, model.height).data;
    const plane = model.width * model.height;
    const data = new Float32Array(3 * plane);
    const mean = [0.485, 0.456, 0.406];
    const std = [0.229, 0.224, 0.225];
    for (let i = 0; i < plane; i++) {
      for (let chIdx = 0; chIdx < 3; chIdx++) {
        data[chIdx * plane + i] = ((img[i * 4 + chIdx] ?? 0) / 255 - (mean[chIdx] ?? 0)) / (std[chIdx] ?? 1);
      }
    }
    const tensor = new ort.Tensor("float32", data, [1, 3, model.height, model.width]);
    const results = await model.session.run({ [model.inputName]: tensor });
    const outName = (model.session.outputNames as string[])[0];
    const out = outName ? results[outName] : Object.values(results)[0];
    if (!out) return null;
    const raw = out.data as Float32Array;
    const vec = new Float32Array(raw.length);
    let norm = 0;
    for (let i = 0; i < raw.length; i++) { const v = raw[i] ?? 0; vec[i] = v; norm += v * v; }
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < vec.length; i++) vec[i] = (vec[i] ?? 0) / norm;
    return vec;
  } catch {
    return null;
  }
}

export const CAM04_CLASSES = ["dumbbell", "weight_plate", "barbell"];
export const COCO_PERSON = ["person"];
/** Full COCO class list — only "person" is kept, but the output width must match the export. */
export const COCO_CLASSES = [
  "person", "bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck", "boat", "traffic light",
  "fire hydrant", "stop sign", "parking meter", "bench", "bird", "cat", "dog", "horse", "sheep", "cow",
  "elephant", "bear", "zebra", "giraffe", "backpack", "umbrella", "handbag", "tie", "suitcase", "frisbee",
  "skis", "snowboard", "sports ball", "kite", "baseball bat", "baseball glove", "skateboard", "surfboard",
  "tennis racket", "bottle", "wine glass", "cup", "fork", "knife", "spoon", "bowl", "banana", "apple",
  "sandwich", "orange", "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair", "couch",
  "potted plant", "bed", "dining table", "toilet", "tv", "laptop", "mouse", "remote", "keyboard",
  "cell phone", "microwave", "oven", "toaster", "sink", "refrigerator", "book", "clock", "vase",
  "scissors", "teddy bear", "hair drier", "toothbrush",
];
