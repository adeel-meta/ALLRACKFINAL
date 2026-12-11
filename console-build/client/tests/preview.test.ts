import { expect, test } from "bun:test";
import { presentCapturedFrame, previewPersonLabel } from "../src/live/preview";

// Model bitmap copying to expose capture reuse without a second media decoder.
function canvas(width: number, height: number, pixels: number[]) {
  const target = {
    width, height, pixels,
    getContext: () => ({
      drawImage(source: typeof target) { target.pixels = [...source.pixels]; },
    }),
  };
  return target;
}

test("pixels and overlay stay synchronized even as ping-pong captures are reused", () => {
  const preview = canvas(0, 0, []);
  const first = canvas(2, 1, [10, 11]);
  const second = canvas(2, 1, [20, 21]);
  const painted: { timestamp: number; pixels: number[] }[] = [];
  function show(source: typeof first, timestamp: number) {
    presentCapturedFrame(preview as unknown as HTMLCanvasElement, source as unknown as HTMLCanvasElement, () => {
      painted.push({ timestamp, pixels: [...preview.pixels] });
    });
  }
  show(first, 0);
  first.pixels[0] = 30;
  expect(preview.pixels).toEqual([10, 11]);
  show(second, 1);
  show(first, 2);
  expect(painted).toEqual([
    { timestamp: 0, pixels: [10, 11] },
    { timestamp: 1, pixels: [20, 21] },
    { timestamp: 2, pixels: [30, 11] },
  ]);
  expect([preview.width, preview.height]).toEqual([2, 1]);
});

test("missing preview context cannot publish boxes over stale pixels", () => {
  const target = { width: 2, height: 1, getContext: () => null };
  let marked = false;
  expect(() => presentCapturedFrame(target as unknown as HTMLCanvasElement,
    canvas(2, 1, [10, 11]) as unknown as HTMLCanvasElement, () => { marked = true; }))
    .toThrow("Live preview canvas unavailable");
  expect(marked).toBe(false);
});

test("dense person detections display their track when available", () => {
  expect(previewPersonLabel({ trackId: 12 })).toBe("Track 12");
  expect(previewPersonLabel({ trackId: 0 })).toBe("Track 0");
  expect(previewPersonLabel({ trackId: null })).toBe("Person");
  expect(previewPersonLabel({})).toBe("Person");
});
