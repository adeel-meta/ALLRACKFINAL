import { afterEach, expect, test, mock } from "bun:test";
import { isLoopback, nativeProvider } from "../src/live/nativeOrt";

const originalFetch = globalThis.fetch;
const originalLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalLocation) Object.defineProperty(globalThis, "location", originalLocation);
  else delete (globalThis as any).location;
});
const bytes = new Uint8Array([1, 2, 3]).buffer;
const ort = { Tensor: class { constructor(public type: string, public data: Float32Array, public dims: number[]) {} } };
const feeds = { images: { data: new Float32Array([7]), dims: [1] } };
function setup(options: { malformed?: boolean; missing?: boolean; badMeta?: boolean; offline?: boolean; cached?: boolean } = {}) {
  Object.defineProperty(globalThis, "location", { value: { hostname: "localhost" }, configurable: true });
  const calls: string[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push(url);
    if (url.includes("health")) return Response.json({ ok: !options.offline });
    const id = new URL(url, "http://localhost").searchParams.get("id");
    const meta = { id, inputNames: ["images"], outputNames: ["output"], inputShapes: [[1]] };
    if (url.includes("/has")) return Response.json(options.cached ? { has: true, ...meta } : { has: false });
    if (url.includes("/create")) {
      expect(init?.body).toBe(bytes);
      return Response.json(options.badMeta ? {} : meta);
    }
    if (options.missing) return new Response("Missing model", { status: 404 });
    return new Response(new Float32Array([3, 4]), { headers: {
      "X-Output-Name": "output", "X-Output-Dims": options.malformed ? "3" : "2",
    } });
  }) as typeof fetch;
  return calls;
}
test("remote hosts never send tensors or model bytes", async () => {
  expect(isLoopback("localhost.evil.test")).toBe(false);
  expect(isLoopback("192.168.1.1")).toBe(false);
  expect(isLoopback("[::1]")).toBe(true);
  const calls = setup();
  (globalThis as any).location.hostname = "console.example.com";
  expect(await nativeProvider()(ort, bytes, mock(), mock())).toBeNull();
  expect(calls).toHaveLength(0);
});
test("healthy native service receives original tensor and returns validated results", async () => {
  const calls = setup();
  const session = await nativeProvider()(ort, bytes, mock(), mock());
  expect(session.inputMetadata).toEqual([{ shape: [1] }]);
  expect((await session.run(feeds)).output.data).toEqual(new Float32Array([3, 4]));
  expect(calls.filter((c) => c.includes("/create"))).toHaveLength(1);
  await session.release();
  await expect(session.run(feeds)).rejects.toThrow("released");
});
test("cached models do not upload again", async () => {
  const calls = setup({ cached: true });
  const session = await nativeProvider()(ort, bytes, mock(), mock());
  expect(session).not.toBeNull();
  expect(calls.some((c) => c.includes("/create"))).toBe(false);
});
test("unavailable service short circuits without model upload", async () => {
  const calls = setup({ offline: true });
  const provider = nativeProvider();
  expect(await provider(ort, bytes, mock(), mock())).toBeNull();
  expect(await provider(ort, bytes, mock(), mock())).toBeNull();
  expect(calls).toHaveLength(2);
});
test("invalid model metadata falls back before inference", async () => {
  setup({ badMeta: true });
  expect(await nativeProvider()(ort, bytes, mock(), mock())).toBeNull();
});
for (const scenario of [{ malformed: true }, { missing: true }]) {
  test(`failed native output retries same frame in browser once: ${JSON.stringify(scenario)}`, async () => {
    setup(scenario);
    const run = mock(async () => ({ output: "browser" }));
    const release = mock(async () => {});
    const fallback = mock(async () => ({ run, release }));
    const switched = mock();
    const session = await nativeProvider()(ort, bytes, fallback, switched);
    expect(await session.run(feeds)).toEqual({ output: "browser" });
    await session.run(feeds);
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(switched).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]).toEqual([feeds]);
    await session.release();
    expect(release).toHaveBeenCalledTimes(1);
  });
}
