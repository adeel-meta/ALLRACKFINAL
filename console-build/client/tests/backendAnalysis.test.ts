import { expect, spyOn, test } from "bun:test";
import { activeAnalysis, analysisPreview, analysisResult, analyzeUpload, stopActiveAnalysis } from "../src/live/backendAnalysis";

test("upload-first uses ordered source chunks even when streaming is available", async () => {
  const original = globalThis.fetch;
  const id = "e".repeat(32);
  const size = 9 * 1024 * 1024;
  const requests: Array<{ url: string; range: string | null }> = [];
  let config: unknown;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") {
      config = JSON.parse(String(init.body));
      return Response.json({ id, streamSource: true });
    }
    if (init?.method === "PUT") {
      requests.push({ url, range: new Headers(init.headers).get("Content-Range") });
      return Response.json({ status: "uploading" });
    }
    if (url.endsWith("/result")) return Response.json({ frames: [] });
    return Response.json({ status: "done" });
  };
  try {
    await analyzeUpload(new File([new Uint8Array(size)], "test.mp4"), { sampleFps: 1 },
      new AbortController().signal, () => {}, { uploadFirst: true, retainJob: true });
    expect(config).toEqual({ sampleFps: 1, uploadFirst: true, sourceIdentity: expect.any(String) });
    expect(requests).toEqual([
      { url: `/api/video-analysis/jobs/${id}/source`, range: `bytes 0-${8 * 1024 * 1024 - 1}/${size}` },
      { url: `/api/video-analysis/jobs/${id}/source`, range: `bytes ${8 * 1024 * 1024}-${size - 1}/${size}` },
    ]);
  } finally { globalThis.fetch = original; }
});

test("upload-first uses three parallel middle ranges only when the server defers inference", async () => {
  const original = globalThis.fetch;
  const id = "f".repeat(32);
  const size = 29 * 1024 * 1024;
  const requests: string[] = [];
  const progress: number[] = [];
  let concurrent = 0;
  let maximum = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let config: unknown;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") {
      config = JSON.parse(String(init.body));
      return Response.json({ id, streamSource: true, deferredInference: true });
    }
    if (init?.method === "PUT") {
      expect(url).toEndWith("/stream-source");
      requests.push(new Headers(init.headers).get("Content-Range")!);
      if (requests.length > 2) {
        concurrent++;
        maximum = Math.max(maximum, concurrent);
        if (concurrent === 3) release();
        await gate;
        concurrent--;
      }
      return Response.json({ status: "uploading" });
    }
    if (url.endsWith("/result")) return Response.json({ frames: [] });
    return Response.json({ status: "done" });
  };
  try {
    await analyzeUpload(new File([new Uint8Array(size)], "test.mp4"), { sampleFps: 1 },
      new AbortController().signal, () => {}, { uploadFirst: true, retainJob: true,
        onUploadProgress: value => progress.push(value.uploadedBytes) });
    expect(config).toEqual({ sampleFps: 1, uploadFirst: true, sourceIdentity: expect.any(String) });
    expect(requests[0]).toBe(`bytes 0-${512 * 1024 - 1}/${size}`);
    expect(requests[1]).toBe(`bytes ${size - 512 * 1024}-${size - 1}/${size}`);
    expect(requests).toHaveLength(6);
    expect(maximum).toBe(3);
    expect(progress.at(-1)).toBe(size);
    expect(progress.every((value, index) => index === 0 || value >= progress[index - 1]!)).toBe(true);
  } finally { release(); globalThis.fetch = original; }
});

test("full-frame status polls advance the preview cursor and forward native rows", async () => {
  const original = globalThis.fetch;
  const id = "b".repeat(32);
  const cursors: string[] = [];
  const rows: number[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") return Response.json({ id });
    if (init?.method === "PUT") return Response.json({ status: "running" });
    if (url.endsWith("/result")) return Response.json({ frames: [] });
    const cursor = new URL(url, "http://local").searchParams.get("after")!;
    cursors.push(cursor);
    return cursor === "0" ? Response.json({ status: "running", previewFrames: [
      { done: 1, frame: { t: 0 } }, { done: 2, frame: { t: 0.04 } },
    ] }) : Response.json({ status: "done", previewFrames: [{ done: 3, frame: { t: 0.08 } }] });
  };
  try {
    await analyzeUpload<{ frames: Array<{ t: number }> }>(new File(["v"], "test.mp4"),
      { sampleFps: 1, allFrames: true }, new AbortController().signal, () => {},
      { retainJob: true, onPreviewFrames: batch => rows.push(...batch.map(row => row.done)) });
    expect(cursors).toEqual(["0", "2"]);
    expect(rows).toEqual([1, 2, 3]);
  } finally { globalThis.fetch = original; }
});

test("full-frame polling omits preview batches when no consumer needs them", async () => {
  const original = globalThis.fetch;
  const statusUrls: string[] = [];
  const id = "a".repeat(32);
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") return Response.json({ id });
    if (init?.method === "PUT") return Response.json({ status: "running" });
    if (url.endsWith("/result")) return Response.json({ frames: [] });
    statusUrls.push(url);
    return Response.json({ status: "done" });
  };
  try {
    await analyzeUpload(new File(["v"], "test.mp4"), { sampleFps: 1, allFrames: true },
      new AbortController().signal, () => {}, { retainJob: true });
    expect(statusUrls).toEqual([`/api/video-analysis/jobs/${id}`]);
  } finally { globalThis.fetch = original; }
});

test("older services rejecting background metadata use browser persistence", async () => {
  const original = globalThis.fetch;
  const id = "a".repeat(32);
  const requests: unknown[] = [];
  globalThis.fetch = async (input, init) => {
    if (init?.method === "POST") {
      requests.push(JSON.parse(String(init.body)));
      return requests.length === 1 ? Response.json({ detail: "Invalid configuration" }, { status: 422 }) : Response.json({ id });
    }
    if (init?.method === "PUT") return Response.json({ status: "running" });
    if (String(input).endsWith("/result")) return Response.json({ frames: [] });
    return Response.json({ status: "done" });
  };
  try {
    const result = await analyzeUpload(new File(["v"], "test.mp4"), { sampleFps: 1 },
      new AbortController().signal, () => {}, { retainJob: true, background: { runKey: "key", videoName: "test.mp4" } });
    expect(requests).toEqual([expect.objectContaining({ sampleFps: 1, sourceIdentity: expect.any(String), background: { runKey: "key", videoName: "test.mp4" } }), { sampleFps: 1 }]);
    expect(result.backgroundEvents).toBe(false);
  } finally { globalThis.fetch = original; }
});

test("publishes the report before evidence and merges the final manifest", async () => {
  const original = globalThis.fetch;
  const id = "6".repeat(32);
  let polls = 0;
  let resultReads = 0;
  const early: unknown[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") return Response.json({ id });
    if (init?.method === "PUT") return Response.json({ status: "running" });
    if (url.endsWith("/report")) return Response.json({ frames: [1], events: [{ t: 1 }, { t: 2 }] });
    if (url.endsWith("/result")) { resultReads++; return Response.json({ frames: [] }); }
    return ++polls === 1 ? Response.json({ status: "running", reportReady: true })
      : Response.json({ status: "done", evidence: { clips: ["event-0.mp4", null], errors: [1], elapsedSeconds: 3 } });
  };
  try {
    const result = await analyzeUpload<{ frames: number[]; events: Array<{ t: number; clip?: string }>; elapsedSeconds: number }>(
      new File(["v"], "test.mp4"), { sampleFps: 1 }, new AbortController().signal, () => {},
      { retainJob: true, onReport: report => early.push(report) });
    expect(early).toEqual([{ frames: [1], events: [{ t: 1 }, { t: 2 }] }]);
    expect(result.result.events).toEqual([{ t: 1, clip: "event-0.mp4" }, { t: 2 }]);
    expect(result.result.elapsedSeconds).toBe(3);
    expect(resultReads).toBe(0);
  } finally { globalThis.fetch = original; }
});

test("a failed optional report fetch falls back to the complete result", async () => {
  const original = globalThis.fetch;
  const id = "5".repeat(32);
  let polls = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") return Response.json({ id });
    if (init?.method === "PUT") return Response.json({ status: "running" });
    if (url.endsWith("/report")) return new Response(null, { status: 503 });
    if (url.endsWith("/result")) return Response.json({ frames: [42] });
    return ++polls === 1 ? Response.json({ status: "running", reportReady: true }) : Response.json({ status: "done" });
  };
  try {
    const result = await analyzeUpload<{ frames: number[] }>(new File(["v"], "test.mp4"),
      { sampleFps: 1 }, new AbortController().signal, () => {}, { retainJob: true, onReport: () => { throw new Error("unexpected"); } });
    expect(result.result.frames).toEqual([42]);
  } finally { globalThis.fetch = original; }
});

test("rack analysis can return the report and clip before downloading frame details", async () => {
  const original = globalThis.fetch;
  const id = "8".repeat(32);
  const resultUrls: string[] = [];
  const event = { kind: "INCONCLUSIVE", clip: "event-0.mp4" };
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (!url.includes("/result")) return Response.json({ status: "done" });
    resultUrls.push(url);
    return url.endsWith("?view=summary")
      ? Response.json({ frames: [], sampleCount: 2765, events: [event] })
      : Response.json({ frames: [1, 2], events: [event] });
  };
  try {
    const signal = new AbortController().signal;
    const { result } = await analyzeUpload(new File(["v"], "test.webm"), { sampleFps: 5 }, signal, () => {}, {
      resumeJobId: id, summaryFirst: true, retainJob: true,
    });
    expect(result).toMatchObject({ frames: [], sampleCount: 2765, events: [event] });
    const details = await analysisResult<{ frames: number[] }>(id, signal, false);
    expect(details.frames).toEqual([1, 2]);
    expect(resultUrls).toEqual([`/api/video-analysis/jobs/${id}/result?view=summary`, `/api/video-analysis/jobs/${id}/result`]);
  } finally { globalThis.fetch = original; }
});

test("resuming a finished background job reports download progress and preserves server ownership", async () => {
  const original = globalThis.fetch;
  const id = "7".repeat(32);
  const ownership: boolean[] = [];
  const stages: string[] = [];
  globalThis.fetch = async (input) => String(input).endsWith("/result")
    ? Response.json({ frames: [42] })
    : Response.json({ status: "done", backgroundEvents: true });
  try {
    const response = await analyzeUpload<{ frames: number[] }>(new File(["v"], "test.mp4"), { sampleFps: 5 },
      new AbortController().signal, () => {}, {
        retainJob: true, resumeJobId: id,
        onJob: job => ownership.push(job.backgroundEvents),
        onStage: stage => stages.push(stage),
      });
    expect(response).toEqual({ id, result: { frames: [42] }, backgroundEvents: true });
    expect(ownership.at(-1)).toBe(true);
    expect(stages.some(stage => stage.includes("MiB received"))).toBe(true);
  } finally { globalThis.fetch = original; }
});

test("a report survives a job that fails while preparing event videos", async () => {
  const original = globalThis.fetch;
  const id = "4".repeat(32);
  const reports: unknown[] = [];
  globalThis.fetch = async (input, init) => {
    if (init?.method === "POST") return Response.json({ id });
    if (init?.method === "PUT") return Response.json({ status: "running" });
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    if (String(input).endsWith("/report")) return Response.json({ frames: [1], events: [] });
    return Response.json({ status: "failed", reportReady: true, error: "Event video preparation failed" });
  };
  try {
    await expect(analyzeUpload(new File(["v"], "test.mp4"), { sampleFps: 1 },
      new AbortController().signal, () => {}, { retainJob: true, onReport: report => reports.push(report) }))
      .rejects.toThrow("Event video preparation failed");
    expect(reports).toEqual([{ frames: [1], events: [] }]);
  } finally { globalThis.fetch = original; }
});

test("a Python service started before the update still accepts an ordered upload", async () => {
  const original = globalThis.fetch;
  const id = "2".repeat(32);
  const chunks: Array<string | null> = [];
  const size = 8 * 1024 * 1024 + 1;
  globalThis.fetch = async (input, init) => {
    if (init?.method === "POST") return Response.json({ id });
    if (init?.method === "PUT") {
      expect(String(input)).toEndWith(`/jobs/${id}/source`);
      chunks.push(new Headers(init.headers).get("content-range"));
      return Response.json({ status: "uploading" });
    }
    if (String(input).endsWith("/result")) return Response.json({ frames: [] });
    if (init?.method === "DELETE") return Response.json({ ok: true });
    return Response.json({ status: chunks.length === 2 ? "done" : "uploading" });
  };
  try {
    await analyzeUpload(new File([new Uint8Array(size)], "video.mp4"), { sampleFps: 1 },
      new AbortController().signal, () => undefined);
    expect(chunks).toEqual([`bytes 0-${size - 2}/${size}`, `bytes ${size - 1}-${size - 1}/${size}`]);
  } finally {
    globalThis.fetch = original;
  }
});

test("reports live analysis before the upload request completes", async () => {
  const original = globalThis.fetch;
  const id = "9".repeat(32);
  let finishUpload!: () => void;
  let uploaded = false;
  const blockedUpload = new Promise<void>(resolve => { finishUpload = resolve; });
  const updates: string[] = [];
  globalThis.fetch = async (input, init) => {
    if (init?.method === "POST") return Response.json({ id, streamSource: true });
    if (init?.method === "PUT") {
      await blockedUpload;
      uploaded = true;
      return Response.json({ status: "running" });
    }
    if (String(input).endsWith("/result")) return Response.json({ frames: [] });
    return Response.json(uploaded ? { status: "done" } : {
      status: "running", progress: { frame: { t: 1 }, done: 1, total: 5, skipped: 0, elapsedSeconds: 1 },
      liveEvents: [], liveLog: ["Sample ready"],
    });
  };
  try {
    await analyzeUpload(new File(["video"], "test.mp4"), { sampleFps: 1 },
      new AbortController().signal, () => {}, { retainJob: true, onLiveUpdate: ({ log }) => {
        if (!uploaded && log.includes("Sample ready")) updates.push("before upload finished");
        finishUpload();
      } });
    expect(updates).toEqual(["before upload finished"]);
  } finally { finishUpload(); globalThis.fetch = original; }
});

test("forwards provisional events and logs separately from the final result", async () => {
  const original = globalThis.fetch;
  const id = "e".repeat(32);
  const event = { t: 3, kind: "TAKE", label: "Take" };
  const updates: unknown[] = [];
  globalThis.fetch = async (input, init) => {
    if (init?.method === "POST") return Response.json({ id, streamSource: true });
    if (String(input).endsWith("/stream-source")) return Response.json({ status: "running" });
    if (String(input).endsWith("/result")) return Response.json({ frames: [], events: [] });
    return Response.json({ status: "done", liveEvents: [event], liveLog: ["Processing"] });
  };
  try {
    const { result } = await analyzeUpload(new File(["video"], "test.webm"), { sampleFps: 1 },
      new AbortController().signal, () => {}, { retainJob: true, onLiveUpdate: update => updates.push(update) });
    expect(updates).toEqual([{ events: [event], log: ["Processing"] }]);
    expect(result.events).toEqual([]);
  } finally { globalThis.fetch = original; }
});

test("a large upload sends the head, tail and middle into one analysis job", async () => {
  const original = globalThis.fetch;
  const id = "a".repeat(32);
  const ranges: string[] = [];
  let creates = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/jobs") && init?.method === "POST") {
      creates++;
      return Response.json({ id, streamSource: true }, { status: 201 });
    }
    if (url.endsWith(`/jobs/${id}/stream-source`) && init?.method === "PUT") {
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
      `bytes 0-${512 * 1024 - 1}/${size}`,
      `bytes ${size - 512 * 1024}-${size - 1}/${size}`,
      `bytes ${512 * 1024}-${(8 * 1024 + 512) * 1024 - 1}/${size}`,
      `bytes ${(8 * 1024 + 512) * 1024}-${size - 512 * 1024 - 1}/${size}`,
    ]);
  } finally {
    globalThis.fetch = original;
  }
});

test("upload progress reports acknowledged bytes through the final chunk", async () => {
  const original = globalThis.fetch;
  const id = "b".repeat(32);
  const progress: Array<{ uploadedBytes: number; totalBytes: number; chunk: number; elapsedSeconds: number }> = [];
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith("/jobs") && init?.method === "POST") return Response.json({ id, streamSource: true });
    if (String(input).endsWith("/stream-source")) return Response.json({ status: "uploading" }, { status: 202 });
    if (String(input).endsWith("/result")) return Response.json({ frames: [] });
    return Response.json({ status: "done" });
  };
  try {
    const size = 9 * 1024 * 1024;
    await analyzeUpload(new File([new Uint8Array(size)], "test.webm"), { sampleFps: 1 }, new AbortController().signal,
      () => {}, { retainJob: true, onUploadProgress: p => progress.push(p) });
    expect(progress.map(p => p.uploadedBytes)).toEqual([0, 0, 512 * 1024, 512 * 1024, 1024 * 1024, 1024 * 1024, size]);
    expect(progress.at(-1)?.totalBytes).toBe(size);
    expect(progress.at(-1)?.chunk).toBe(3);
    expect(progress.every(p => p.elapsedSeconds >= 0)).toBe(true);
  } finally { globalThis.fetch = original; }
});

test("a small video also has non-overlapping bootstrap ranges", async () => {
  const original = globalThis.fetch;
  const ranges: string[] = [];
  const size = 2 * 1024 * 1024;
  globalThis.fetch = async (input, init) => {
    if (init?.method === "POST") return Response.json({ id: "8".repeat(32), streamSource: true });
    if (init?.method === "PUT") {
      ranges.push(new Headers(init.headers).get("Content-Range")!);
      return Response.json({ status: "running" });
    }
    if (String(input).endsWith("/result")) return Response.json({ frames: [] });
    return Response.json({ status: "done" });
  };
  try {
    await analyzeUpload(new File([new Uint8Array(size)], "test.mp4"), { sampleFps: 1 },
      new AbortController().signal, () => {}, { retainJob: true });
    expect(ranges).toEqual([
      `bytes 0-${512 * 1024 - 1}/${size}`,
      `bytes ${size - 512 * 1024}-${size - 1}/${size}`,
      `bytes ${512 * 1024}-${size - 512 * 1024 - 1}/${size}`,
    ]);
  } finally { globalThis.fetch = original; }
});

test("resume rejects a job whose upload was interrupted", async () => {
  const original = globalThis.fetch;
  const methods: string[] = [];
  globalThis.fetch = async (_input, init) => {
    methods.push(init?.method ?? "GET");
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    return Response.json({ status: "running", receivedBytes: 10, totalBytes: 100 });
  };
  try {
    await expect(analyzeUpload(new File(["video"], "test.mp4"), { sampleFps: 1 },
      new AbortController().signal, () => {}, { retainJob: true, resumeJobId: "7".repeat(32) }))
      .rejects.toThrow("upload was incomplete");
    expect(methods).toEqual(["GET", "DELETE"]);
  } finally { globalThis.fetch = original; }
});

test("a conflicting active job is neither deleted nor retried", async () => {
  const original = globalThis.fetch;
  const requests: string[] = [];
  globalThis.fetch = async (input, init) => {
    requests.push(`${init?.method} ${input}`);
    return Response.json({ detail: "Analysis already running." }, { status: 409 });
  };
  try {
    await expect(analyzeUpload(new File(["video"], "test.webm"), { sampleFps: 1 }, new AbortController().signal,
      () => {})).rejects.toThrow("Analysis already running.");
    expect(requests).toEqual(["POST /api/video-analysis/jobs"]);
  } finally { globalThis.fetch = original; }
});

test("a failed chunk reports restart instructions, stops uploading and cleans up only its own job", async () => {
  const original = globalThis.fetch;
  const id = "c".repeat(32);
  const requests: string[] = [];
  let puts = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push(`${init?.method} ${url}`);
    if (init?.method === "POST") return Response.json({ id, streamSource: true });
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    if (init?.method === "PUT") {
      puts++;
      return puts === 1 ? Response.json({ status: "uploading" }) : new Response("Bad gateway", { status: 502 });
    }
    return Response.json({ status: "uploading", totalBytes: 17 * 1024 * 1024, receivedRanges: [[0, 512 * 1024]] });
  };
  try {
    await expect(analyzeUpload(new File([new Uint8Array(17 * 1024 * 1024)], "test.webm"), { sampleFps: 1 },
      new AbortController().signal, () => {})).rejects.toThrow("after 0.5 of 17.0 MiB received");
    expect(puts).toBe(2);
    expect(requests.at(-1)).toBe(`DELETE /api/video-analysis/jobs/${id}`);
    expect(requests.some(r => r.includes("active-jobs"))).toBe(false);
  } finally { globalThis.fetch = original; }
});

test("Stop aborts an upload request and does not send the next chunk", async () => {
  const original = globalThis.fetch;
  const id = "d".repeat(32);
  const controller = new AbortController();
  let puts = 0;
  globalThis.fetch = async (_input, init) => {
    if (init?.method === "POST") return Response.json({ id, streamSource: true });
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    if (init?.method !== "PUT") return Response.json({ status: "uploading" });
    puts++;
    controller.abort(new DOMException("Stopped by operator", "AbortError"));
    expect(init?.signal?.aborted).toBe(true);
    throw init?.signal?.reason;
  };
  try {
    await expect(analyzeUpload(new File([new Uint8Array(9 * 1024 * 1024)], "test.webm"), { sampleFps: 1 },
      controller.signal, () => {})).rejects.toThrow("Stopped by operator");
    expect(puts).toBe(1);
  } finally { globalThis.fetch = original; }
});

test("Stop explicitly cancels a server-owned background job", async () => {
  const original = globalThis.fetch;
  const id = "a".repeat(32);
  const controller = new AbortController();
  const requests: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push(`${init?.method ?? "GET"} ${url}`);
    if (init?.method === "POST") return Response.json({ id, backgroundEvents: true });
    if (init?.method === "DELETE") return Response.json({ stopped: true });
    if (init?.method === "PUT") {
      controller.abort(new DOMException("Stopped", "AbortError"));
      throw init.signal?.reason;
    }
    return Response.json({ status: "running" });
  };
  try {
    await expect(analyzeUpload(new File(["v"], "test.mp4"), { sampleFps: 1 }, controller.signal, () => {},
      { background: { runKey: "key", videoName: "test.mp4" }, retainJob: true })).rejects.toThrow("Stopped");
    expect(requests).toContain(`DELETE /api/video-analysis/active-job/${id}`);
    expect(requests).not.toContain(`DELETE /api/video-analysis/jobs/${id}`);
  } finally { globalThis.fetch = original; }
});

test("job discovery is read-only, and stopping targets only the observed server job", async () => {
  const originalFetch = globalThis.fetch;
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const id = "e".repeat(32);
  const other = "f".repeat(32);
  const job = { id: other, status: "running", equipmentOnly: false, receivedBytes: 100, totalBytes: 100, done: 5, total: 10 };
  const entries = new Map([["all-rack-video-analysis-job", id]]);
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: (key: string) => entries.get(key) ?? null,
    removeItem: (key: string) => entries.delete(key),
  } });
  const requests: string[] = [];
  globalThis.fetch = async (input, init) => {
    requests.push(`${init?.method} ${input}`);
    return init?.method === "DELETE" ? Response.json({ stopped: true }) : Response.json({ job });
  };
  try {
    expect(await activeAnalysis(new AbortController().signal)).toEqual(job);
    expect(await stopActiveAnalysis(other)).toBe(true);
    expect(requests).toEqual(["undefined /api/video-analysis/active-job", `DELETE /api/video-analysis/active-job/${other}`]);
    expect(entries.get("all-rack-video-analysis-job")).toBe(id);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, "sessionStorage", originalStorage);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  }
});

test("upload timeout gives a restart instruction without retrying the uncertain chunk", async () => {
  const originalFetch = globalThis.fetch;
  const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
  const timeout = spyOn(AbortSignal, "timeout").mockImplementation(ms => ms === 180_000
    ? AbortSignal.abort(new DOMException("Timed out", "TimeoutError")) : originalTimeout(ms));
  let puts = 0;
  globalThis.fetch = async (_input, init) => {
    if (init?.method === "POST") return Response.json({ id: "f".repeat(32), streamSource: true });
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    if (init?.method === undefined) return Response.json({ status: "uploading" });
    puts++;
    init?.signal?.throwIfAborted();
    throw new Error("Upload should have timed out");
  };
  try {
    await expect(analyzeUpload(new File(["video"], "test.webm"), { sampleFps: 1 },
      new AbortController().signal, () => {})).rejects.toThrow("timed out after 3 minutes");
    expect(puts).toBe(1);
  } finally { globalThis.fetch = originalFetch; timeout.mockRestore(); }
});

test("a lost final upload response keeps the job when the server received the video", async () => {
  const original = globalThis.fetch;
  const id = "1".repeat(32);
  let puts = 0;
  globalThis.fetch = async (input, init) => {
    if (init?.method === "POST") return Response.json({ id, streamSource: true });
    if (init?.method === "PUT") {
      puts++;
      throw new TypeError("Connection reset");
    }
    if (String(input).endsWith("/result")) return Response.json({ frames: [1] });
    if (String(input).endsWith(id)) return Response.json({ status: "done", totalBytes: 1, receivedRanges: [[0, 1]] });
    throw new Error(`Unexpected request: ${input}`);
  };
  try {
    const result = await analyzeUpload(new File(["v"], "test.webm"), { sampleFps: 1 }, new AbortController().signal,
      () => {}, { retainJob: true });
    expect(result.id).toBe(id);
    expect(puts).toBe(1);
  } finally { globalThis.fetch = original; }
});

test("progress and a timed-out result body are retried without deleting the job", async () => {
  const original = globalThis.fetch;
  const id = "2".repeat(32);
  let polls = 0;
  let reads = 0;
  const stages: string[] = [];
  globalThis.fetch = async (input, init) => {
    if (init?.method === "POST") return Response.json({ id, streamSource: true });
    if (init?.method === "PUT") return Response.json({ status: "running" });
    if (String(input).endsWith("/result")) {
      reads++;
      if (reads === 1) return new Response(new ReadableStream({ start(stream) {
        stream.error(new DOMException("Signal timed out during body read", "TimeoutError"));
      } }));
      return Response.json({ frames: [1] });
    }
    if (String(input).endsWith(id) && init?.method !== "DELETE") {
      return ++polls === 1 ? new Response(null, { status: 502 }) : Response.json({ status: "done" });
    }
    throw new Error(`Unexpected ${init?.method} ${input}`);
  };
  try {
    const output = await analyzeUpload(new File(["video"], "test.webm"), { sampleFps: 1 }, new AbortController().signal,
      () => {}, { retainJob: true, onStage: message => stages.push(message) });
    expect(output.result.frames).toEqual([1]);
    expect(polls).toBe(2);
    expect(reads).toBe(2);
    expect(stages.filter(stage => stage.includes("Reconnecting"))).toHaveLength(2);
  } finally { globalThis.fetch = original; }
});

test("after retries are exhausted Resume downloads the same job without reupload", async () => {
  const original = globalThis.fetch;
  const id = "3".repeat(32);
  const methods: string[] = [];
  let reachable = false;
  globalThis.fetch = async (input, init) => {
    methods.push(init?.method ?? "GET");
    if (init?.method === "POST") return Response.json({ id, streamSource: true });
    if (init?.method === "PUT") return Response.json({ status: "running" });
    if (String(input).endsWith("/result")) {
      return reachable ? Response.json({ frames: [1] }) : new Response(null, { status: 504 });
    }
    if (String(input).endsWith(id)) return Response.json({ status: "done" });
    throw new Error(`Unexpected request: ${input}`);
  };
  try {
    const file = new File(["v"], "test.webm");
    const signal = new AbortController().signal;
    await expect(analyzeUpload(file, { sampleFps: 1 }, signal, () => {}, { retainJob: true }))
      .rejects.toThrow("Resume analysis to reconnect");
    reachable = true;
    const output = await analyzeUpload(file, { sampleFps: 1 }, signal, () => {}, { retainJob: true, resumeJobId: id });
    expect(output.result.frames).toEqual([1]);
    expect(methods.filter(method => method !== "GET")).toEqual(["POST", "PUT"]);
  } finally { globalThis.fetch = original; }
});


test("an expired preview is transient while a later matching sample remains displayable", async () => {
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = async (input) => {
    calls.push(String(input));
    if (String(input).endsWith("/preview/1")) return Response.json({ detail: "Preview sample expired" }, { status: 409 });
    return new Response("jpeg bytes", { headers: { "Content-Type": "image/jpeg" } });
  };
  try {
    const signal = new AbortController().signal;
    expect(await analysisPreview("a".repeat(32), 1, signal)).toBeNull();
    const later = await analysisPreview("a".repeat(32), 4, signal);
    expect(await later?.text()).toBe("jpeg bytes");
    expect(calls).toHaveLength(2);
  } finally { globalThis.fetch = original; }
});

test("preview service failures remain visible instead of being treated as expired samples", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ detail: "Preview service unavailable" }, { status: 503 });
  try {
    await expect(analysisPreview("a".repeat(32), 1, new AbortController().signal)).rejects.toThrow("Preview service unavailable");
  } finally { globalThis.fetch = original; }
});

test("a resumable upload keeps committed chunks and resumes the original file", async () => {
  const original = globalThis.fetch;
  const id = "c".repeat(32);
  const file = new File([new Uint8Array(100)], "resume.webm", { lastModified: 1 });
  const sent: string[] = [];
  const committed: Array<[number, number]> = [];
  let identity = "";
  let received = 0;
  let disconnect = true;
  let deleted = false;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") {
      identity = JSON.parse(String(init.body)).sourceIdentity;
      return Response.json({ id, streamSource: true, deferredInference: true });
    }
    if (init?.method === "DELETE") { deleted = true; return Response.json({}); }
    if (init?.method === "PUT") {
      const range = new Headers(init.headers).get("Content-Range")!;
      sent.push(range);
      const [, from, to] = /bytes (\d+)-(\d+)\//.exec(range)!;
      if (disconnect && Number(from) !== 0) throw new TypeError("connection lost");
      committed.push([Number(from), Number(to) + 1]);
      received += Number(to) + 1 - Number(from);
      return Response.json({ status: "uploading" });
    }
    if (url.endsWith("/result")) return Response.json({ frames: [] });
    return Response.json({ status: received === 100 ? "done" : "uploading", streaming: true,
      uploadFirst: true, sourceIdentity: identity, totalBytes: 100, receivedBytes: received, receivedRanges: committed });
  };
  try {
    await expect(analyzeUpload(file, { sampleFps: 1 }, new AbortController().signal, () => {},
      { uploadFirst: true, retainJob: true })).rejects.toThrow("Resume analysis");
    expect(deleted).toBe(false);
    disconnect = false;
    const result = await analyzeUpload(file, { sampleFps: 1 }, new AbortController().signal, () => {},
      { resumeJobId: id, uploadFirst: true, retainJob: true });
    expect(result.id).toBe(id);
    expect(received).toBe(100);
    expect(sent.filter(range => range === "bytes 0-24/100")).toHaveLength(1);
  } finally { globalThis.fetch = original; }
}, 10000);

test("expired sign-in retains an interrupted upload without cancelling its server job", async () => {
  const original = globalThis.fetch;
  const id = "9".repeat(32);
  const methods: string[] = [];
  globalThis.fetch = async (_input, init) => {
    methods.push(init?.method ?? "GET");
    if (init?.method === "POST") return Response.json({ id, streamSource: true, deferredInference: true, backgroundEvents: true });
    return Response.json({ error: "Sign in" }, { status: 401 });
  };
  try {
    await expect(analyzeUpload(new File(["video"], "test.mp4"), { sampleFps: 1 },
      new AbortController().signal, () => {}, { uploadFirst: true, retainJob: true }))
      .rejects.toMatchObject({ jobId: id, message: expect.stringContaining("sign in again") });
    expect(methods).not.toContain("DELETE");
    expect(methods.filter(method => method === "PUT")).toHaveLength(1);
  } finally { globalThis.fetch = original; }
});
