import { expect, test } from "bun:test";
import { buildMarkedAss } from "../src/live/markedAss";
import type { LabZones, PipelineOutput } from "../src/live/pipeline";

const zones = {
  rackMain: [[0, 0], [200, 0], [200, 200]],
  rackCenter: [[300, 0], [400, 0], [400, 200]],
  mirror: [[500, 0], [600, 0], [600, 200]],
} as LabZones;
const box = { x0: 10, y0: 20, x1: 40, y1: 50, conf: .9, cls: "dumbbell" };
const output = {
  physicalSlots: [], trackIdentity: { 3: "P1" },
  identities: [{ identity: "P1", trackIds: [3] }], events: [],
  frames: [{
    t: 0, reused: false, slotPending: [], slotStates: [],
    equipment: [box], displayEquipment: [{ det: { ...box, x0: 12 }, stale: true, observedAt: 0 }],
    persons: [{ trackId: 3, box: [60, 20, 100, 130], carrying: true }],
  }],
} as unknown as PipelineOutput;

test("marked export follows the visible zone, detection and stabilization switches", () => {
  const off = buildMarkedAss(output, zones, 640, 360, 2, 1,
    { showBoxes: false, showZones: false, steadyBoxes: true });
  expect(off).toContain("Observed 0.00s");
  expect(off).not.toContain("RACK · MAIN");
  expect(off).not.toContain("P1 · T3");
  expect(off).not.toContain("Last seen");
  const on = buildMarkedAss(output, zones, 640, 360, 2, 1,
    { showBoxes: true, showZones: true, steadyBoxes: true });
  expect(on).toContain("RACK · MAIN");
  expect(on).toContain("P1 · T3 · CARRYING");
  expect(on).toContain("Last seen 0:00");
  const raw = buildMarkedAss(output, zones, 640, 360, 2, 1,
    { showBoxes: true, showZones: false, steadyBoxes: false });
  expect(raw).not.toContain("Last seen");
  expect(raw).toContain("90%");
});

test("marked video resolves early previews from the report and leaves uncertain tracks pending", () => {
  const frame = output.frames[0]!;
  const person = frame.persons[0]!;
  const report = {
    ...output,
    trackIdentity: { 6: "P6", 19: "P6" },
    frames: [
      { ...frame, persons: [{ ...person, trackId: 6, identity: "P6" }] },
      { ...frame, t: 1, persons: [
        { ...person, trackId: 19, identity: null },
        { ...person, trackId: 20, identity: null },
      ] },
    ],
  };
  const ass = buildMarkedAss(report, zones, 640, 360, 2, 1);
  expect(ass).toContain("P6 · T6");
  expect(ass).toContain("P6 · T19");
  expect(ass).toContain("Pending · T20");
  expect(ass).not.toContain("Pending · T19");
});
