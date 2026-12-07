import { expect, test } from "bun:test";
import { PersonTracker, type Det } from "./fixtures/retired-lab/pipeline";
import { DetectionDisplay } from "./fixtures/retired-lab/detectionDisplay";
import { countZonePlates, validEquipmentZones, equipmentCalibration } from "../src/live/equipmentZones";
import { RackPersistence } from "./fixtures/retired-lab/rackPersistence";
import { SlotHistory } from "./fixtures/retired-lab/physicalSlots";
import { buildEquipmentAss } from "../src/live/markedAss";

const person = (x = 10, conf = 0.9): Det => ({ x0:x, y0:10, x1:x+40, y1:130, cls:"person", conf });
const item = (x = 10): Det => ({ x0:x, y0:10, x1:x+30, y1:40, cls:"dumbbell", conf:0.9 });

test("a lost person without ReID evidence cannot reuse a retained ID", () => {
  const tracker = new PersonTracker(0.4);
  tracker.update([person()],[],0);
  const id = tracker.update([person()],[],1)[0]!.trackId;
  expect(tracker.update([],[],15)).toEqual([]);
  expect(tracker.update([person(12)],[],31)[0]!.trackId).not.toBe(id);
  tracker.update([],[],62);
  expect(tracker.update([person()],[],62.1)[0]!.trackId).not.toBe(id);
});

test("ReID recovers a retained ID at thirty seconds and expires it afterwards", () => {
  const tracker = new PersonTracker(0.4);
  const a = new Float32Array([1,0]), similar = new Float32Array([.7,Math.sqrt(.51)]);
  tracker.update([person()],[a],0);
  const id = tracker.update([person()],[a],1)[0]!.trackId;
  tracker.update([],[],15);
  expect(tracker.update([person(12)],[similar],31)[0]!.trackId).toBe(id);
  tracker.update([],[],62);
  expect(tracker.update([person()],[a],62.1)[0]!.trackId).not.toBe(id);
});

test("rack presence requires three real observations; brief misses remain unknown", () => {
  const rack = new RackPersistence();
  expect(rack.update([item()],0,1)).toEqual([]);
  expect(rack.update([item()],1,1)).toEqual([]);
  expect(rack.update([item()],2,1)).toHaveLength(1);
  expect(rack.update([],3,1)).toHaveLength(1);
  expect(rack.slotEvidence(["empty"],[[0,0,50,50]])).toEqual(["unknown"]);
  expect(rack.update([],5,1)).toHaveLength(1);
  expect(rack.update([],6,1)).toHaveLength(0);
  expect(rack.slotEvidence(["empty"],[[0,0,50,50]])).toEqual(["empty"]);
  expect(rack.slotEvidence(["occupied"],[[0,0,50,50]],[{...item(),cls:"barbell"}])).toEqual(["occupied"]);
});

test("reused frames cannot confirm a new rack detection or advance EMPTY", () => {
  const rack = new RackPersistence(), state = new SlotHistory();
  rack.update([item()],0,1);
  for(let t=1;t<=15;t++) {
    rack.update([item()],t,1,true);
    state.update(rack.slotEvidence(["unknown"],[[0,0,50,50]])[0]!,t,10,1);
  }
  expect(rack.ready).toBe(false);
  expect(state.state).toBe("unknown");
});

test("projection jitter needs three agreeing observations", () => {
  const rack = new RackPersistence();
  expect(rack.projectionEvidence([true])).toEqual([true]);
  for(const state of [false,true,false,true,false,false])
    expect(rack.projectionEvidence([state])).toEqual([true]);
  expect(rack.projectionEvidence([false])).toEqual([false]);
});

test("long-gap reuse rejects conflicting appearance and ambiguous same-position matches", () => {
  const a = new Float32Array([1,0]), b = new Float32Array([0,1]);
  const tracker = new PersonTracker(0.4);
  tracker.update([person()],[a],0);
  const id = tracker.update([person()],[a],1)[0]!.trackId;
  expect(tracker.update([person()],[b],20)[0]!.trackId).not.toBe(id);
  const crowded = new PersonTracker(0.4);
  crowded.update([person(10),person(13)],[],0);
  const old = crowded.update([person(10),person(13)],[],1).map(v=>v.trackId);
  expect(old).not.toContain(crowded.update([person(11)],[],25)[0]!.trackId);
});

test("strong ReID can recover a person away from the old box before thirty seconds", () => {
  const tracker = new PersonTracker(0.4);
  const emb = new Float32Array([1,0]);
  tracker.update([person()],[emb],0);
  const id = tracker.update([person()],[emb],1)[0]!.trackId;
  expect(tracker.update([person(150)],[emb],26)[0]!.trackId).toBe(id);
});

test("stationary display boxes bridge one missing sample and expire with their last-seen timestamp", () => {
  const display = new DetectionDisplay();
  const first = item();
  display.update([first],0);
  const current = item(12);
  const rows = display.update([current],1);
  expect(rows[0]!.det.x0).toBeCloseTo(10.8);
  expect(current.x0).toBe(12);
  const missed = display.update([],2);
  expect(missed[0]!.stale).toBe(true);
  expect(missed[0]!.observedAt).toBe(1);
  expect(display.update([],3.01)).toEqual([]);
});

test("display continuity never keeps a moving item after it is missed", () => {
  const display = new DetectionDisplay();
  display.update([item()],0);
  display.update([item(18)],1);
  expect(display.update([],2)).toEqual([]);
});

test("calibrated machine and plate-rack zones count each unambiguous plate once", () => {
  const zones = [
    {id:"machine",name:"Press",type:"machine" as const,points:[[0,0],[0.4,0],[0.4,1],[0,1]] as [number,number][]},
    {id:"rack",name:"Plate rack",type:"plate_rack" as const,points:[[0.6,0],[1,0],[1,1],[0.6,1]] as [number,number][]},
  ];
  expect(validEquipmentZones(zones)).toBe(true);
  const plate = (x:number) => ({...item(x),cls:"weight_plate"});
  expect(countZonePlates([plate(5),plate(65),plate(40)],zones,100,100)).toEqual({counts:{machine:1,rack:1},unassigned:1});
  expect(validEquipmentZones([{...zones[0],points:[[0,0],[0,1]]}])).toBe(false);
  expect(countZonePlates([plate(5)],[zones[0]!,{...zones[0]!,id:"overlap"}],100,100).unassigned).toBe(1);
  const exported = equipmentCalibration(zones,100,100);
  expect(exported.machines[0]!.points[1]).toEqual([1024,0]);
  expect(exported.plateRacks).toHaveLength(1);
  expect(exported.zones).toEqual(zones);
  const ass=buildEquipmentAss([{t:0,plates:[plate(5)]}],zones,100,100,1);
  expect(ass).toContain("Calibrated Press");
  expect(ass).toContain("Observed 0.00s");
});
