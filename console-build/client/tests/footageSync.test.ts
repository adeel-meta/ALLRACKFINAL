import { expect, test } from "bun:test";
import { inferencePercent, matchingAnalysedFrame } from "../src/live/footageSync";

test("playback uses detections near the displayed timestamp", () => {
  const rows = [0, 1 / 30, 2 / 30].map((t, id) => ({ frame: { t, id } }));
  expect(matchingAnalysedFrame(rows, 1 / 30 + 0.002, 0.005)?.id).toBe(1);
  expect(matchingAnalysedFrame(rows, 0.048, 0.005)).toBeNull();
  expect(matchingAnalysedFrame(rows, 1, 0.2)).toBeNull();
  expect(matchingAnalysedFrame([], 0, 0.2)).toBeNull();
});

test("a slow detector never supplies boxes for footage ahead of its analysed range", () => {
  const rows = [{ t: 0 }, { t: 0.2 }, { t: 1.4 }];
  expect(matchingAnalysedFrame(rows, 0.075, 0.2)?.t).toBe(0);
  expect(matchingAnalysedFrame(rows, 0.8, 0.2)).toBeNull();
  expect(matchingAnalysedFrame(rows, 1.41, 0.2)?.t).toBe(1.4);
  expect(matchingAnalysedFrame(rows, 1.47, 0.2)).toBeNull();
});

test("unknown native-frame totals remain indeterminate until an estimate exists", () => {
  expect(inferencePercent(90, 0)).toBeNull();
  expect(inferencePercent(90, 0, true)).toBeNull();
  expect(inferencePercent(12, 120)).toBe(10);
  expect(inferencePercent(130, 120)).toBe(99);
  expect(inferencePercent(130, 120, true)).toBe(100);
});
