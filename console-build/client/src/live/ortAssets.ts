// ONNX Runtime Web files, bundled with the console as data assets.
//
// Nothing the Live Model Lab runs is fetched from a CDN or a
// third-party host: every byte below is served by the console's own
// asset route — the route already proven to deliver the model
// weights — and reaches the runtime as in-memory bytes or blob URLs.
//
// - ort-api.bin: ort.wasm.min.js (49,026 bytes), the runtime's UMD
//   API script. Fetched as bytes, wrapped in a text/javascript Blob,
//   and injected as a <script> from the blob URL (see loadOrt in
//   ort.ts). It cannot ship under a .js name: the platform build
//   requires exactly one JS bundle in the client output.
// - ort-glue.bin: ort-wasm-simd-threaded.mjs (24,618 bytes), the
//   Emscripten glue module the backend dynamic-imports on first
//   session creation. Same treatment: loadOrt points
//   ort.env.wasm.wasmPaths.mjs at a blob URL built from these bytes,
//   because a module import needs a JavaScript MIME type that the
//   asset route only guarantees for a blob the page creates itself.
//   Before staging it, loadOrt patches the glue's one binary-name
//   resolution expression (see patchGlueBinaryResolution in
//   ort.ts): with wasmBinary set, ORT installs no locateFile hook
//   and the glue's fallback resolves the binary name against its
//   own blob: import.meta.url, which throws "Invalid URL" — the
//   patch swaps that expression for the bare filename, which is
//   never actually used once the binary is in memory.
// - parts/ort-wasm-simd-threaded.part-*.wasm: the backend binary
//   (11,246,032 bytes) in two parts — the same parts pattern as the
//   rack weights (modelParts.ts), because the serving route drops
//   large single responses. loadOrt reassembles it and hands it to
//   the runtime in memory as env.wasm.wasmBinary, so the glue
//   instantiates it without fetching anything — a blob: URL fetch
//   (the previous staging) is refused by the Muse shell's CSP
//   connect-src, which is what kept the lab on "Rack model not
//   loaded" for the operator. The network only ever carries the
//   two parts, over the console's own asset route.
//
// Before this, the runtime and its backend were fetched from a CDN:
// in the operator's browser the small API script arrived but the
// backend fetch failed, and every session creation died with
// "no available backend found. ERR: [wasm] TypeError: Failed to
// fetch" — for the rack model and the ReID model alike — even
// though the weights themselves had downloaded fine. All three files
// are copied byte-identical from the onnxruntime-web@1.20.1 npm package
// (node_modules/onnxruntime-web/dist/): ort-api.bin md5
// 8699f690b2de44ca92a8e2c3150a0e87, ort-glue.bin md5
// f5f6d7a8fb2f9f4b6af76a5006ff8134, and the reassembled wasm md5
// c7f0f84dfcb1be2bd677e6155b20f344. The `with { type: "file" }`
// attribute makes the bundler emit each file as a plain asset.

import ortApiUrl from "../assets/ort/ort-api.bin" with { type: "file" };
import ortGlueUrl from "../assets/ort/ort-glue.bin" with { type: "file" };
import wasmPart00 from "../assets/ort/parts/ort-wasm-simd-threaded.part-00.wasm" with { type: "file" };
import wasmPart01 from "../assets/ort/parts/ort-wasm-simd-threaded.part-01.wasm" with { type: "file" };

export const ORT_API_URL: string = ortApiUrl;
export const ORT_GLUE_URL: string = ortGlueUrl;
export const ORT_WASM_PART_URLS: string[] = [wasmPart00, wasmPart01];

export const ORT_WASM_TOTAL_BYTES = 11_246_032;
