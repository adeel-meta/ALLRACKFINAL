import { expect, test } from "bun:test";
import { canSaveEvent, eventWindows } from "./fixtures/retired-lab/eventEvidence";
import { observeSlots, SlotHistory, validSlotBoxes, type SlotBox } from "./fixtures/retired-lab/physicalSlots";
import { PersonTracker, runBrowserPipeline, type Det, type FrameInput, type LabZones } from "./fixtures/retired-lab/pipeline";

const makeDet = ([x0, y0, x1, y1]: SlotBox, cls = "dumbbell", conf = 0.9): Det => ({ x0, y0, x1, y1, cls, conf });
const slot: SlotBox = [100, 100, 120, 120];
const parked = makeDet([107, 100, 127, 120]);
const carried = makeDet([115, 100, 135, 120]);
const boxes = Array.from({ length: 32 }, (_, i): SlotBox =>
  i === 0 ? [0.1, 0.1, 0.12, 0.12] : [(i * 25 + 150) / 1000, 0.1, (i * 25 + 170) / 1000, 0.12]);
const config = { rackFull: 32, holdSeconds: 10, graceSeconds: 300, carryWindowSeconds: 5, carryHoldSeconds: 3,
  sampleFps: 1, ptsPlus: 1, ptsMinus: -1 };
const native = (points: [number, number][]): [number, number][] => points.map(([x, y]) => [x * 2.56, y * 1.44]);
const zones: LabZones = {
  rackMain: native([[90, 65], [119, 65], [119, 210], [90, 210]]),
  rackCenter: native([[800, 800], [830, 800], [830, 830], [800, 830]]),
  mirror: native([[0, 800], [30, 800], [30, 830], [0, 830]]),
};
const actor = makeDet([122, 80, 168, 175], "person");
const reracker = makeDet([123, 95, 169, 215], "person");
const frame = (t: number, dumbbells: Det[], persons: Det[] = []): FrameInput => ({
  t, dumbbells, persons, barbellDets: [], plates: 0, barbells: 0,
});

test("visible equipment survives person overlap; an occluded vacancy is unknown", () => {
  const obstruction: SlotBox = [90, 90, 130, 160];
  expect(observeSlots([slot], [parked], [obstruction]).states).toEqual(["occupied"]);
  expect(observeSlots([slot], [], [obstruction]).states).toEqual(["unknown"]);
  expect(observeSlots([slot], [], []).states).toEqual(["unknown"]);
  expect(observeSlots([slot], [], [], false, [true]).states).toEqual(["empty"]);
  expect(observeSlots([slot], [parked], [], true).states).toEqual(["unknown"]);
  expect(validSlotBoxes(boxes)).toBe(true);
  expect(validSlotBoxes([boxes[0], ...boxes.slice(0, 31)])).toBe(false);
});

test("one equipment centre fills one cell; an overlapping neighbour can be unknown", () => {
  const neighbour: SlotBox = [120, 100, 130, 120];
  const result = observeSlots([slot, neighbour], [parked], []);
  expect(result.matches.size).toBe(1);
  expect(result.states).toEqual(["occupied", "unknown"]);
});

test("visible EMPTY time pauses across occlusion, resets on occupancy and requires ten seconds at startup", () => {
  const state = new SlotHistory();
  for (let t = 0; t < 10; t++) expect(state.update("empty", t, 10, 1)).toBeNull();
  expect(state.update("empty", 10, 10, 1)?.baseline).toBe(true);
  for (let t = 11; t <= 21; t++) state.update("occupied", t, 10, 1);
  for (let t = 22; t <= 28; t++) state.update("empty", t, 10, 1);
  state.update("occupied", 29, 10, 1);
  for (let t = 30; t <= 36; t++) state.update("empty", t, 10, 1);
  for (let t = 37; t <= 50; t++) expect(state.update("unknown", t, 10, 1)).toBeNull();
  for (let t = 51; t <= 54; t++) expect(state.update("empty", t, 10, 1)).toBeNull();
  expect(state.update("empty", 55, 10, 1)).toEqual({ state: "empty", observedAt: 30, baseline: false });
});

test("stable motion and weak observations maintain a track without creating weak-only IDs", () => {
  const strong = (x: number) => makeDet([x, 0, x + 20, 80], "person");
  const tracker = new PersonTracker(0.4);
  expect(tracker.update([strong(0)], [], 0)[0]?.confirmed).toBe(false);
  const id = tracker.update([strong(7)], [], 1)[0]!.trackId;
  const weak = (x: number) => makeDet([x, 0, x + 20, 80], "person", 0.2);
  expect(tracker.update([weak(14), weak(160)], [], 2).map(t => t.trackId)).toEqual([id]);
  expect(tracker.update([strong(22)], [], 3)[0]?.trackId).toBe(id);
});

test("near-rack observations bridge a gap without increasing rack sample count", () => {
  const near = (x: number) => makeDet([x, 90, x + 20, 170], "person");
  const input = [frame(0, [], [near(0)]), frame(1, [], [near(48)])];
  input[1]!.personBetween = [{ t: 1 / 3, persons: [near(16)] }, { t: 2 / 3, persons: [near(32)] }];
  const out = runBrowserPipeline(input, null, 1000, 1000, config);
  expect(out.frames).toHaveLength(2);
  expect(out.tracks).toHaveLength(1);
});

test("scores a late return to the actual re-racker and clips from pickup through re-rack", () => {
  const input = Array.from({ length: 345 }, (_, t) => frame(t,
    t < 4 || t >= 327 ? [parked] : t <= 7 || (t >= 324 && t < 327) ? [carried] : [],
    t < 15 ? [actor] : t >= 322 ? [reracker] : []));
  const out = runBrowserPipeline(input, null, 1000, 1000, config, zones, { slotBoxes: boxes });
  expect(out.events.map(e => [e.kind, e.t, e.points])).toEqual([["TAKE", 4, 0], ["MISSING", 304, -1], ["RETURN", 327, 1]]);
  const [take, missing, returned] = out.events;
  expect(take!.confirmedAt).toBe(5);
  expect(returned!.confirmedAt).toBe(329);
  expect(returned!.trackId).not.toBe(take!.trackId);
  expect(eventWindows(take!, out.events, 345, 300)).toEqual([{ start: 4, end: 14 }, { start: 322, end: 332 }]);
  expect(eventWindows(returned!, out.events, 345, 300)).toEqual([{ start: 4, end: 14 }, { start: 322, end: 332 }]);
  expect(eventWindows(missing!, out.events, 345, 300)).toEqual([{ start: 4, end: 14 }, { start: 304, end: 314 }]);
});

test("a bench handoff and a coincidental slot refill keep the original taker", () => {
  const sitter = makeDet([142, 80, 193, 171], "person");
  const handed = makeDet([136, 100, 156, 120]);
  const input = Array.from({ length: 75 }, (_, t) => frame(t,
    t < 4 || t >= 53 ? [parked] : t <= 7 ? [carried] : t <= 11 ? [handed] : [],
    t < 8 ? [actor] : t < 20 ? [sitter] : []));
  const out = runBrowserPipeline(input, null, 1000, 1000, config, zones, { slotBoxes: boxes });
  expect(out.events.map(e => [e.kind, e.trackId, e.points])).toEqual([["TAKE", 1, 0], ["PENDING", 1, 0]]);
  expect(out.events[0]?.holderTrackId).toBe(1);
});

test("two items can share a carrier without reusing one item crossing for both slots", () => {
  const secondParked = makeDet([107, 130, 127, 150]);
  const secondCarried = makeDet([115, 130, 135, 150]);
  const pairSlots = boxes.map((box, i): SlotBox => i === 1 ? [0.10, 0.13, 0.12, 0.15] : box);
  const input = Array.from({ length: 75 }, (_, t) => frame(t, t < 4 ? [parked, secondParked] :
    t <= 7 ? [carried, secondCarried] : [], t < 20 ? [actor] : []));
  const out = runBrowserPipeline(input, null, 1000, 1000, config, zones, { slotBoxes: pairSlots });
  expect(out.events.filter(e => e.kind === "TAKE").map(e => [e.slot, e.trackId])).toEqual([[0, 1], [1, 1]]);
  expect(new Set(out.events.filter(e => e.kind === "TAKE").map(e => e.pickupGroup)).size).toBe(1);
  expect(out.scoredPlus + out.scoredMinus).toBe(0);
  const oneVisible = input.map(f => ({ ...f, dumbbells: f.dumbbells.filter(det => det !== secondCarried) }));
  const uncertain = runBrowserPipeline(oneVisible, null, 1000, 1000, config, zones, { slotBoxes: pairSlots });
  expect(uncertain.events.filter(e => e.kind === "TAKE").map(e => e.slot)).toEqual([0]);
  expect(uncertain.events.some(e => e.kind === "UNCONFIRMED")).toBe(false);
});


test("an item first detected in a visible person's hand can have an unknown slot", () => {
  const moving = makeDet([123, 100, 143, 120]);
  const input = Array.from({ length: 14 }, (_, t) => frame(t, t < 4 ? [] : [t === 4 ? carried : moving], [actor]));
  const out = runBrowserPipeline(input, null, 1000, 1000, config, zones);
  expect(out.events.map(e => [e.kind, e.t, e.slot])).toEqual([["TAKE", 4, null], ["PENDING", 4, null]]);
  expect(out.events[0]?.evidence).toBe("carrying");
});

test("a person first seen with equipment does not create a rack pickup", () => {
  const moving = makeDet([123, 100, 143, 120]);
  const input = Array.from({ length: 14 }, (_, t) =>
    frame(t, t < 4 ? [] : [t <= 5 ? carried : moving], t < 4 ? [] : [actor]));
  const out = runBrowserPipeline(input, null, 1000, 1000, config, zones);
  expect(out.events).toEqual([]);
});

test("occlusion and a person walking across a stationary item create no events", () => {
  const cover = makeDet([99, 83, 140, 186], "person");
  const input = Array.from({ length: 20 }, (_, t) => frame(t,
    t === 6 || t === 7 ? [] : [parked], t >= 4 && t < 10 ? [cover] : []));
  const out = runBrowserPipeline(input, null, 1000, 1000, config, zones, { slotBoxes: boxes });
  expect(out.events).toEqual([]);
  expect(out.frames[6]?.slotObservations?.[0]).toBe("unknown");
  expect(out.frames[7]?.slotsOccupied).toBe(1);
});

test("a return with an unknown slot can close the sole expired take", () => {
  const input = Array.from({ length: 345 }, (_, t) => frame(t,
    t < 4 || t >= 327 ? [parked] : t <= 7 || (t >= 324 && t < 327) ? [carried] : [],
    t < 15 ? [actor] : t >= 322 ? [reracker] : []));
  const out = runBrowserPipeline(input, null, 1000, 1000, config, zones);
  expect(out.events.map(e => [e.kind, e.slot, e.takeId, e.points])).toEqual([
    ["TAKE", null, 1, 0], ["MISSING", null, 1, -1], ["RETURN", null, 1, 1],
  ]);
});

test("event evidence follows the take ID across unknown or different slot IDs", () => {
  const input = Array.from({ length: 345 }, (_, t) => frame(t,
    t < 4 || t >= 327 ? [parked] : t <= 7 || (t >= 324 && t < 327) ? [carried] : [],
    t < 15 ? [actor] : t >= 322 ? [reracker] : []));
  const out = runBrowserPipeline(input, null, 1000, 1000, config, zones);
  const returned = out.events.find(event => event.kind === "RETURN")!;
  expect(eventWindows({ ...returned, slot: 11 }, out.events, 345, 300)).toEqual([{ start: 4, end: 14 }, { start: 322, end: 332 }]);
});

test("a placement without a matching pickup gets review footage and keeps zero points", () => {
  const input = Array.from({ length: 40 }, (_, t) => frame(t,
    t < 4 || t >= 17 ? [parked] : t >= 14 ? [carried] : [],
    t >= 12 ? [reracker] : []));
  const out = runBrowserPipeline(input, null, 1000, 1000, config, zones);
  const event = out.events.find(event => event.kind === "RETURN")!;
  expect(event).toBeDefined();
  expect(event.takeId).toBeNull();
  expect(event.points).toBe(0);
  expect(event.scored).toBe(false);
  expect(canSaveEvent(event)).toBe(true);
  expect(eventWindows(event, out.events, 40, 300)).toEqual([{ start: event.t - 5, end: event.t + 5 }]);
  expect(canSaveEvent({ ...event, confirmed: false })).toBe(false);
});

test("a machine placement masks the slot and cannot close the take", () => {
  const atBench = makeDet([107, 130, 127, 150]);
  const approaching = makeDet([115, 130, 135, 150]);
  const input = Array.from({ length: 60 }, (_, t) => frame(t,
    t < 4 ? [parked] : t <= 7 ? [carried] : t >= 37 ? [atBench] : t >= 34 ? [approaching] : [],
    t < 15 ? [actor] : t >= 32 ? [reracker] : []));
  const ground = { ...zones, machines: [{ name: "Press", type: "bench" as const,
    points: native([[114,135],[120,135],[120,146],[114,146]]) }] };
  const cells = boxes.map((box, i): SlotBox => i === 1 ? [0.10, 0.13, 0.12, 0.15] : box);
  const out = runBrowserPipeline(input, null, 1000, 1000, config, ground, { slotBoxes: cells });
  expect(out.events.filter(e => e.kind === "TAKE")).toHaveLength(1);
  expect(out.events.filter(e => e.kind === "RETURN")).toHaveLength(0);
  expect(out.frames[40]!.slotObservations![1]).toBe("unknown");
});
