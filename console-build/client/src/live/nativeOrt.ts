// Use the existing native service only on loopback consoles. Remote consoles
// retain browser inference; video tensors must not silently leave the device.
export function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

type Meta = { id: string; inputNames: string[]; outputNames: string[]; inputShapes: (number | string)[][] };
function metadata(value: any, id: string): Meta {
  if (value?.id !== id || !Array.isArray(value.inputNames) || value.inputNames.length !== 1
    || typeof value.inputNames[0] !== "string" || !Array.isArray(value.outputNames)
    || value.outputNames.length !== 1 || typeof value.outputNames[0] !== "string"
    || !Array.isArray(value.inputShapes) || value.inputShapes.length !== 1
    || !Array.isArray(value.inputShapes[0])) throw new Error("Invalid native model metadata");
  return value;
}

export function nativeProvider() {
  let health: Promise<boolean> | undefined;
  return async (ort: any, source: ArrayBuffer | string, fallback: () => Promise<any>, onFallback: () => void): Promise<any | null> => {
    if (typeof location === "undefined" || !isLoopback(location.hostname) || !globalThis.crypto?.subtle) return null;
    try {
      health ??= fetch("/api/native-infer/health", { signal: AbortSignal.timeout(1500) })
        .then(async (r) => r.ok && (await r.json()).ok === true).catch(() => false);
      if (!await health) { health = undefined; return null; }
      const id = typeof source === "string" ? source : Array.from(
        new Uint8Array(await crypto.subtle.digest("SHA-256", source)),
        (value) => value.toString(16).padStart(2, "0"),
      ).join("");
      const lookup = await fetch(`/api/native-infer/has?id=${id}`, { signal: AbortSignal.timeout(typeof source === "string" ? 12000 : 3000) });
      if (!lookup.ok) throw new Error("Native model lookup failed");
      const cached = await lookup.json();
      let meta: Meta;
      if (cached.has === true || cached.found === true) meta = metadata(cached, id);
      else {
        if (typeof source === "string") return null;
        if (cached.has !== false && cached.found !== false) throw new Error("Invalid native cache response");
        const created = await fetch(`/api/native-infer/create?id=${id}`, {
          method: "POST", body: source, headers: { "Content-Type": "application/octet-stream" },
          signal: AbortSignal.timeout(30000),
        });
        if (!created.ok) throw new Error("Native model creation failed");
        meta = metadata(await created.json(), id);
      }
      let browser: Promise<any> | undefined;
      let released = false;
      const session = {
        inputNames: meta.inputNames, outputNames: meta.outputNames,
        inputMetadata: meta.inputShapes.map((shape) => ({ shape })),
        async run(feeds: Record<string, any>) {
          if (released) throw new Error("Session has been released");
          if (browser) return (await browser).run(feeds);
          try {
            const inputName = meta.inputNames[0]!;
            const tensor = feeds[inputName];
            const query = new URLSearchParams({ id, input: inputName, shape: tensor.dims.join(",") });
            const response = await fetch(`/api/native-infer/run?${query}`, {
              method: "POST", body: tensor.data, headers: { "Content-Type": "application/octet-stream" },
              signal: AbortSignal.timeout(60000),
            });
            if (!response.ok) throw new Error("Native inference failed");
            const name = response.headers.get("X-Output-Name");
            const shape = response.headers.get("X-Output-Dims");
            if (name !== meta.outputNames[0] || shape === null) throw new Error("Invalid native output metadata");
            const dims = shape === "" ? [] : shape.split(",").map(Number);
            if (dims.some((d) => !Number.isSafeInteger(d) || d < 0)) throw new Error("Invalid native output dimensions");
            const buffer = await response.arrayBuffer();
            if (buffer.byteLength !== dims.reduce((n, d) => n * d, 1) * 4) throw new Error("Incomplete native output");
            return { [name!]: new ort.Tensor("float32", new Float32Array(buffer), dims) };
          } catch (error) {
            console.warn("Native inference unavailable; switching this model to browser inference.", error);
            if (!browser) { onFallback(); browser = fallback(); }
            return (await browser).run(feeds);
          }
        },
        async release() {
          released = true;
          if (browser) await (await browser).release();
        },
      };
      return session;
    } catch (error) {
      console.warn("Native model unavailable; using browser inference.", error);
      return null;
    }
  };
}
