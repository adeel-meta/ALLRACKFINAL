import { expect, test } from "bun:test";
import { inferencePercent, matchingFootageFrame } from "../src/live/footageSync";

test("footage shows a box only for a matching presentation timestamp", () => {
  const rows = [0, 1 / 30, 2 / 30].map((t, id) => ({ frame: { t, id } }));
  expect(matchingFootageFrame(rows, 1 / 30 + 0.002)?.id).toBe(1);
  expect(matchingFootageFrame(rows, 0.048)).toBeNull();
  expect(matchingFootageFrame(rows, 1)).toBeNull();
  expect(matchingFootageFrame([], 0)).toBeNull();
});

test("unknown native-frame totals remain indeterminate until an estimate exists", () => {
  expect(inferencePercent(90, 0)).toBeNull();
  expect(inferencePercent(90, 0, true)).toBeNull();
  expect(inferencePercent(12, 120)).toBe(10);
  expect(inferencePercent(130, 120)).toBe(99);
  expect(inferencePercent(130, 120, true)).toBe(100);
});
