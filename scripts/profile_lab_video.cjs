// Measure decoding and the recovered Lab models without opening the console or scoring events.
const { spawn } = require("node:child_process");
const { readFileSync, readdirSync } = require("node:fs");
const { resolve } = require("node:path");
const ort = require("../console-build/node_modules/onnxruntime-web");

const ROOT = resolve(__dirname, "..");
const SIDE = 640;
const FRAME_BYTES = SIDE * SIDE * 3;
const MODEL_OPTIONS = { executionProviders: ["wasm"] };
const REID_MEAN = [0.485, 0.456, 0.406];
const REID_STD = [0.229, 0.224, 0.225];

function signature(frame) {
  const result = new Uint8Array(160 * 90);
  for (let y = 0; y < 90; y++) {
    for (let x = 0; x < 160; x++) {
      const i = (Math.floor(y * SIDE / 90) * SIDE + x * 4) * 3;
      result[y * 160 + x] = (frame[i] * 77 + frame[i + 1] * 150 + frame[i + 2] * 29) >> 8;
    }
  }
  return result;
}

function changed(a, b) {
  let count = 0;
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i] - b[i]) > 24) count++;
  }
  return count >= a.length * 0.01;
}

function tensor(frame, width, height, box) {
  const plane = width * height;
  const data = new Float32Array(plane * 3);
  for (let y = 0; y < height; y++) {
    const srcY = box ? Math.floor(box.y0 + y * (box.y1 - box.y0) / height) : y;
    for (let x = 0; x < width; x++) {
      const srcX = box ? Math.floor(box.x0 + x * (box.x1 - box.x0) / width) : x;
      const i = (srcY * SIDE + srcX) * 3;
      for (let c = 0; c < 3; c++) {
        const value = frame[i + c] / 255;
        data[c * plane + y * width + x] = box ? (value - REID_MEAN[c]) / REID_STD[c] : value;
      }
    }
  }
  return new ort.Tensor("float32", data, [1, 3, height, width]);
}

function overlap(a, b) {
  const area = (r) => (r.x1 - r.x0) * (r.y1 - r.y0);
  const intersect = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0))
    * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  return intersect / (area(a) + area(b) - intersect);
}

function people(output) {
  const [, channels, anchors] = output.dims;
  if (channels !== 84) throw new Error(`Expected YOLOv8n COCO output, got ${output.dims}`);
  const at = (c, i) => output.data[c * anchors + i];
  const clamp = (x) => Math.max(0, Math.min(SIDE, x));
  const candidates = [];
  for (let i = 0; i < anchors; i++) {
    const conf = at(4, i);
    if (conf < 0.4) continue;
    let c = 5;
    while (c < channels && at(c, i) <= conf) c++;
    if (c < channels) continue;
    const [x, y, w, h] = [at(0, i), at(1, i), at(2, i), at(3, i)];
    const box = { x0: clamp(x - w / 2), y0: clamp(y - h / 2),
      x1: clamp(x + w / 2), y1: clamp(y + h / 2), conf };
    if (box.x1 > box.x0 && box.y1 > box.y0) candidates.push(box);
  }
  const selected = [];
  for (const box of candidates.sort((a, b) => b.conf - a.conf)) {
    if (!selected.some((other) => overlap(box, other) > 0.45)) selected.push(box);
  }
  return selected;
}

async function run(session, input) {
  const results = await session.run({ [session.inputNames[0]]: input });
  return results[session.outputNames[0]];
}

async function main() {
  const [video = "test-clips/test.webm", fpsText = "1", threadsText = "2", limitText] = process.argv.slice(2);
  const fps = Number(fpsText);
  const threads = Number(threadsText);
  const limit = Number(limitText);
  if (![0.5, 1, 2].includes(fps) || !Number.isInteger(threads) || threads < 1 || threads > 4
      || (limitText !== undefined && (!Number.isInteger(limit) || limit < 1))) {
    throw new Error("Usage: node scripts/profile_lab_video.cjs [video] [0.5|1|2 fps] [1–4 threads] [frame limit]");
  }

  const started = performance.now();
  const seconds = () => ((performance.now() - started) / 1000).toFixed(1);
  ort.env.wasm.numThreads = threads;
  const assets = resolve(ROOT, "console-export/dist/assets");
  const parts = readdirSync(assets).filter((file) => /^yolov8n\.part-.*\.onnx$/.test(file)).sort();
  if (parts.length !== 2) throw new Error("Expected both bundled YOLOv8n model parts");
  const rack = await ort.InferenceSession.create(resolve(ROOT, "weights/cam04cctv-v1.onnx"), MODEL_OPTIONS);
  const person = await ort.InferenceSession.create(
    Buffer.concat(parts.map((name) => readFileSync(resolve(assets, name)))), MODEL_OPTIONS,
  );
  const reid = await ort.InferenceSession.create(resolve(ROOT, "yolo26n-reid.onnx"), MODEL_OPTIONS);
  console.log(`Models loaded in ${seconds()}s. Sampling at ${fps} fps with ${threads} WASM thread(s).`);

  const decoder = spawn("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-threads", "2", "-i", video, "-an",
    "-filter_threads", "1",
    "-vf", `fps=${fps},scale=640:640:force_original_aspect_ratio=decrease,pad=640:640:(ow-iw)/2:(oh-ih)/2:color=0x727272`,
    ...(limitText === undefined ? [] : ["-frames:v", limitText]),
    "-threads", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
  ], { stdio: ["ignore", "pipe", "inherit"] });
  const exited = new Promise((done, reject) => {
    decoder.once("error", reject);
    decoder.once("close", done);
  });
  const frame = Buffer.allocUnsafe(FRAME_BYTES);
  let offset = 0, total = 0, analysed = 0, skipped = 0, reidRuns = 0, streak = 0;
  let previous;
  try {
    for await (const chunk of decoder.stdout) {
      for (let i = 0; i < chunk.length;) {
        const size = Math.min(chunk.length - i, FRAME_BYTES - offset);
        chunk.copy(frame, offset, i, i + size);
        offset += size;
        i += size;
        if (offset !== FRAME_BYTES) continue;
        offset = 0;
        total++;
        const sig = signature(frame);
        if (previous && streak < 8 && !changed(sig, previous)) {
          streak++;
          skipped++;
        } else {
          previous = sig;
          streak = 0;
          const input = tensor(frame, SIDE, SIDE);
          await run(rack, input);
          const detections = people(await run(person, input));
          for (const box of detections) {
            await run(reid, tensor(frame, 128, 256, box));
            reidRuns++;
          }
          analysed++;
        }
        if (total % 30 === 0) console.log(`${total} samples · ${seconds()}s elapsed · ${skipped} reused`);
      }
    }
    if (await exited !== 0 || offset !== 0 || total === 0) throw new Error("Video decoding did not complete");
    console.log(`Finished in ${seconds()}s: ${total} samples, ${analysed} detector passes, ${skipped} reused, ${reidRuns} ReID calls.`);
  } finally {
    if (decoder.exitCode === null) decoder.kill();
    await Promise.all([rack.release(), person.release(), reid.release()]);
  }
}

main().then(() => process.exit(0), (error) => {
  console.error(error.message);
  process.exit(1);
});
