import { authenticatedFetch } from "@hatch/space-sdk/client";
const SOURCE = "/media/source";

export function localMediaAvailable() {
  return ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
}

async function mediaError(response: Response) {
  const body = await response.json().catch(() => null);
  return new Error(body?.error ?? `Local media request failed (HTTP ${response.status}).`);
}

export async function stageSource(file: File, signal: AbortSignal): Promise<string | null> {
  if (!localMediaAvailable() || file.size > 1024 ** 3) return null;
  // Probe before sending a large source file to an older or non-local console.
  const probe = await authenticatedFetch("/media/health", { signal, cache: "no-store", credentials: "same-origin" });
  if (!probe.ok || !(await probe.json().catch(() => null))?.ok) return null;
  const post = () => authenticatedFetch(SOURCE, { method: "POST", body: file, signal, credentials: "same-origin" });
  let response = await post();
  if (response.status === 409) {
    await authenticatedFetch("/media/reset", { method: "POST", credentials: "same-origin", signal }).catch(() => null);
    await new Promise((r) => setTimeout(r, 300));
    response = await post();
  }
  if (!response.ok) throw await mediaError(response);
  const { id } = await response.json();
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid source reference.");
  return id;
}

export async function releaseSource(id: string) {
  try {
    const response = await authenticatedFetch(`${SOURCE}/${id}`, {
      method: "DELETE",
      credentials: "same-origin",
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 409) {
      await new Promise((r) => setTimeout(r, 500));
      await authenticatedFetch(`${SOURCE}/${id}`, { method: "DELETE", credentials: "same-origin", signal: AbortSignal.timeout(15000) });
    }
  } catch {
    // best-effort cleanup
  }
}

export async function openSamples(id: string, fps: number, dimensions: { w: number; h: number }, signal: AbortSignal) {
  const response = await authenticatedFetch(`${SOURCE}/${id}/samples?fps=${fps}`, { signal, credentials: "same-origin" });
  if (!response.ok) throw await mediaError(response);
  const sourceWidth = Number(response.headers.get("X-Frame-Width"));
  const sourceHeight = Number(response.headers.get("X-Frame-Height"));
  if (sourceWidth !== dimensions.w || sourceHeight !== dimensions.h || !response.body) {
    await response.body?.cancel();
    throw new Error("Decoded source dimensions differ from the browser video.");
  }
  const reader = response.body.getReader();
  let remaining: Uint8Array = new Uint8Array(0);
  const buffers = new WeakMap<CanvasRenderingContext2D, ImageData>();
  return {
    async read(context: CanvasRenderingContext2D) {
      let frame = buffers.get(context);
      if (!frame) {
        frame = context.createImageData(sourceWidth, sourceHeight);
        buffers.set(context, frame);
      }
      let offset = 0;
      while (offset < frame.data.length) {
        if (!remaining.length) {
          const next = await reader.read();
          if (next.done) throw new Error("Video decoding ended before the last expected sample.");
          remaining = next.value;
        }
        const size = Math.min(remaining.length, frame.data.length - offset);
        frame.data.set(remaining.subarray(0, size), offset);
        remaining = remaining.subarray(size);
        offset += size;
      }
      context.putImageData(frame, 0, 0);
    },
    async close() {
      await reader.cancel().catch(() => {});
    },
  };
}

export async function encodeMedia(id: string, mode: "marked" | "clip" | "equipment", signal: AbortSignal, options: { marks: string } | { windows: Array<{ start: number; end: number }> }) {
  let path = `${SOURCE}/${id}/${mode}`;
  if ("windows" in options) path += "?windows=" + encodeURIComponent(JSON.stringify(options.windows));
  const response = await authenticatedFetch(path, {
    method: "POST",
    signal,
    credentials: "same-origin",
    body: "marks" in options ? options.marks : null,
  });
  if (!response.ok) throw await mediaError(response);
  return response.blob();
}

export async function uploadEventClip(id: string, clip: Blob) {
  const mime = clip.type.startsWith("video/mp4") ? "video/mp4" : "video/webm";
  const response = await authenticatedFetch(`./clips/${id}`, {
    method: "POST", body: clip, headers: { "Content-Type": mime },
    signal: AbortSignal.timeout(180000),
  }).catch(() => { throw new Error("The event video upload was interrupted. Retry saving the event videos."); });
  await verifyEventClip(id, response);
}

export class ExpiredAnalysisVideo extends Error {}

export async function saveAnalysisClip(id: string, jobId: string, clip: string) {
  let response: Response | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      response = await authenticatedFetch(`./clips/${id}/analysis`, {
        method: "POST", body: JSON.stringify({ jobId, clip }), headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(210_000),
      });
      if (attempt === 0 && [408, 502, 503, 504].includes(response.status)) {
        await response.body?.cancel().catch(() => undefined);
        continue;
      }
      break;
    } catch {
      if (attempt === 1) throw new Error("Saving the event video was interrupted. Retry saving the event videos.");
    }
  }
  if (!response) throw new Error("Saving the event video was interrupted. Retry saving the event videos.");
  if (response.status === 410) throw new ExpiredAnalysisVideo((await mediaError(response)).message);
  await verifyEventClip(id, response);
}

/** Continue independent transfers and remember verified clips across retries. */
export async function saveAnalysisClips(entries: Array<{ id: string; clip: string }>, jobId: string,
  uploaded: Set<string>, onProgress?: (index: number, total: number) => void): Promise<void> {
  const failures: Array<{ id: string; error: unknown }> = [];
  for (const [index, entry] of entries.entries()) {
    if (uploaded.has(entry.id)) continue;
    onProgress?.(index + 1, entries.length);
    try {
      await saveAnalysisClip(entry.id, jobId, entry.clip);
      uploaded.add(entry.id);
    } catch (error) {
      failures.push({ id: entry.id, error });
    }
  }
  if (failures.length) {
    const firstError = failures[0]!.error;
    const detail = firstError instanceof Error ? firstError.message : "Video transfer failed.";
    const message = `${uploaded.size} of ${entries.length} event videos saved; ${failures.length} failed. ${detail}`;
    if (failures.every(({ error }) => error instanceof ExpiredAnalysisVideo)) throw new ExpiredAnalysisVideo(message);
    throw new Error(message);
  }
}

async function verifyEventClip(id: string, response: Response) {
  if (!response.ok) throw await mediaError(response);
  const receipt = await response.json();
  const mime = receipt.clip === `${id}.mp4` ? "video/mp4" : receipt.clip === `${id}.webm` ? "video/webm" : null;
  if (receipt.ok !== true || !mime) throw new Error(`Video save for ${id} was not acknowledged.`);
  const stored = await authenticatedFetch(`./clips/${receipt.clip}`, {
    method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(10000),
  });
  if (!stored.ok || !stored.headers.get("content-type")?.startsWith(mime)) {
    throw new Error(`Saved video for ${id} could not be retrieved.`);
  }
}
