// Connect the recovered bundle's ONNX Runtime to the local backend.
(() => {
  const pending = new Map();
  const failed = new Set();
  const wasm = new Map();
  const hashes = new WeakMap();

  function modelId(bytes) {
    if (!hashes.has(bytes)) {
      hashes.set(bytes, crypto.subtle.digest("SHA-256", bytes).then((hash) =>
        Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("")
      ));
    }
    return hashes.get(bytes);
  }

  async function findOrCreate(id, bytes) {
    const query = new URLSearchParams({ id });
    const lookup = await fetch(`/api/native-infer/has?${query}`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!lookup.ok) throw new Error(`Native cache lookup returned ${lookup.status}`);
    const cached = await lookup.json();
    if (cached.has || cached.found) return cached;
    if (cached.has !== false && cached.found !== false) throw new Error("Invalid cache response");

    const response = await fetch(`/api/native-infer/create?${query}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: bytes,
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`Native model upload returned ${response.status}`);
    const session = await response.json();
    if (session.id !== id) throw new Error("Invalid native session response");
    return session;
  }

  function getNativeSession(id, bytes) {
    if (failed.has(id)) return null;
    if (!pending.has(id)) {
      const attempt = findOrCreate(id, bytes).catch((error) => {
        failed.add(id);
        console.warn("Using browser WASM for this model", error);
        return null;
      }).finally(() => pending.delete(id));
      pending.set(id, attempt);
    }
    return pending.get(id);
  }

  function nativeSession(ort, meta) {
    const inputName = meta.inputNames[0];
    return {
      inputNames: meta.inputNames,
      outputNames: meta.outputNames,
      inputMetadata: meta.inputShapes.map((shape) => ({ shape })),
      async run(feeds) {
        const tensor = feeds[inputName];
        const query = new URLSearchParams({
          id: meta.id,
          input: inputName,
          shape: tensor.dims.join(","),
        });
        const response = await fetch(`/api/native-infer/run?${query}`, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: tensor.data,
        });
        if (!response.ok) throw new Error(`Native inference returned ${response.status}`);
        const name = response.headers.get("X-Output-Name");
        const dims = response.headers.get("X-Output-Dims");
        const result = new Float32Array(await response.arrayBuffer());
        return { [name]: new ort.Tensor("float32", result, dims ? dims.split(",").map(Number) : []) };
      },
      async release() {},
    };
  }

  function wrapOrt(ort) {
    if (!ort?.InferenceSession || ort.__allrackNativeWrapped) return ort;
    ort.__allrackNativeWrapped = true;
    const createWasm = ort.InferenceSession.create.bind(ort.InferenceSession);
    ort.InferenceSession.create = async (model, options) => {
      if (!crypto.subtle || !(model instanceof ArrayBuffer || model instanceof Uint8Array)) {
        return createWasm(model, options);
      }
      const id = await modelId(model);
      const meta = await getNativeSession(id, model);
      if (meta) return nativeSession(ort, meta);
      if (!wasm.has(id)) {
        if (ort.env?.wasm) ort.env.wasm.proxy = false;
        wasm.set(id, createWasm(model, { ...options, executionProviders: ["wasm"] }));
      }
      return wasm.get(id);
    };
    return ort;
  }

  let ort = wrapOrt(window.ort);
  Object.defineProperty(window, "ort", {
    configurable: true,
    enumerable: true,
    get: () => ort,
    set: (runtime) => { ort = wrapOrt(runtime); },
  });
})();
