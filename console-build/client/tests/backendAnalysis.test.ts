import { expect, test } from "bun:test";
import { analyzeUpload } from "../src/live/backendAnalysis";

test("a large upload sends ordered chunks into one analysis job", async () => {
  const original = globalThis.fetch;
  const id = "a".repeat(32);
  const ranges: string[] = [];
  let creates = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/jobs") && init?.method === "POST") {
      creates++;
      return Response.json({ id }, { status: 201 });
    }
    if (url.endsWith(`/jobs/${id}/source`) && init?.method === "PUT") {
      ranges.push(new Headers(init.headers).get("Content-Range")!);
      expect(init.body).toBeInstanceOf(Blob);
      return Response.json({ status: "uploading" }, { status: 202 });
    }
    if (url.endsWith(`/jobs/${id}/result`)) return Response.json({ frames: [] });
    if (url.endsWith(`/jobs/${id}`)) return Response.json({ status: "done", progress: {} });
    throw new Error(`Unexpected request: ${url}`);
  };
  try {
    const size = 17 * 1024 * 1024;
    const file = new File([new Uint8Array(size)], "test.webm", { type: "video/webm" });
    const result = await analyzeUpload(file, { sampleFps: 1 }, new AbortController().signal, () => {}, { retainJob: true });
    expect(result.id).toBe(id);
    expect(creates).toBe(1);
    expect(ranges).toEqual([
      `bytes 0-${8 * 1024 * 1024 - 1}/${size}`,
      `bytes ${8 * 1024 * 1024}-${16 * 1024 * 1024 - 1}/${size}`,
      `bytes ${16 * 1024 * 1024}-${size - 1}/${size}`,
    ]);
  } finally {
    globalThis.fetch = original;
  }
});
