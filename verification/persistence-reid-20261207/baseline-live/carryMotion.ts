import type { Det, TrackedPerson } from "./pipeline";

type Point = [number, number];

export function rackDistance(x: number, y: number, polygon: Point[]) {
  let inside = false;
  let nearest = Infinity;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, ay] = polygon[j]!;
    const [bx, by] = polygon[i]!;
    if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside;
    const vx = bx - ax, vy = by - ay;
    const length = vx * vx + vy * vy;
    const f = length ? Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / length)) : 0;
    nearest = Math.min(nearest, Math.hypot(x - ax - f * vx, y - ay - f * vy));
  }
  return inside ? 0 : nearest;
}

export type CarryTransition = {
  kind: "TAKE" | "RETURN";
  t: number;
  confirmedAt: number;
  trackId: number;
  itemId: number;
  slot: number | null;
  point: Point;
  slotCrossing: boolean;
};

type Item = { t: number; det: Det; slot: number | null; owner: TrackedPerson | null | undefined };
type Carry = {
  owner: TrackedPerson;
  first: Item;
  last: Item;
  origin: Item | null;
  pickup: boolean;
  hits: number;
  moved: boolean;
};
type Drop = { first: Item; last: Item; hits: number; count: boolean };
type History = { last: Item; carry?: Carry; drop?: Drop; onRack?: Item; restingSamples: number; previouslyHeld: boolean };

function centre(item: Item): Point {
  return [(item.det.x0 + item.det.x1) / 2, (item.det.y0 + item.det.y1) / 2];
}

function size(item: Item) {
  return Math.min(item.det.x1 - item.det.x0, item.det.y1 - item.det.y0);
}

function travel(a: Item, b: Item) {
  const [x, y] = centre(a), [bx, by] = centre(b);
  return Math.hypot(x - bx, y - by);
}

export class CarryMotion {
  readonly events: CarryTransition[] = [];
  private items = new Map<number, History>();

  constructor(
    private rack: Point[],
    private step: number,
    private settleSamples: number,
    private pixelScale: number,
    private pickupWindow: number,
    private onMachine: (x: number, y: number) => boolean = () => false,
  ) {}

  private near(item: Item) {
    return rackDistance(...centre(item), this.rack) <= Math.max(1.4 * size(item), 12 * this.pixelScale);
  }

  private resting(item: Item) {
    return !this.onMachine(...centre(item)) && (item.slot !== null || rackDistance(...centre(item), this.rack) <= 4 * this.pixelScale);
  }

  private meaningfulMotion(a: Item, b: Item) {
    return travel(a, b) >= Math.max(5 * this.pixelScale, 0.4 * Math.min(size(a), size(b)));
  }

  update(itemId: number, item: Item, hadVisibleOwner: boolean) {
    let state = this.items.get(itemId);
    const previous = state?.last;
    const gap = previous ? item.t - previous.t > this.step * 2.5 : false;
    if (!state) {
      state = { last: item, previouslyHeld: false, restingSamples: 0 };
      this.items.set(itemId, state);
    }
    state.last = item;
    if (gap) {
      state.carry = undefined;
      state.drop = undefined;
      state.onRack = undefined;
      state.restingSamples = 0;
    }
    // Undefined means several overlapping people or no reliable person
    // observation. A missed detection or an ambiguous owner is not a stop.
    if (item.owner === undefined) {
      state.restingSamples = 0;
      state.drop = undefined;
      return;
    }
    if (item.owner) {
      state.restingSamples = 0;
      state.drop = undefined;
      const person = item.owner;
      const [x0, y0, x1, y1] = person.box;
      const reach = rackDistance(x1, (y0 + y1) / 2, this.rack) <= 45 * this.pixelScale ||
        rackDistance((x0 + x1) / 2, (y0 + y1) / 2, this.rack) <= 75 * this.pixelScale;
      let carry = state.carry;
      if (!carry || carry.owner.trackId !== person.trackId || item.t - carry.last.t > this.step * 2.5) {
        const origin = state.onRack && item.t - state.onRack.t <= this.step * 2.5 ? state.onRack : null;
        carry = { owner: person, first: item, last: item, origin, hits: 0, moved: false,
          pickup: !state.previouslyHeld && hadVisibleOwner && reach && !this.onMachine(person.cx, person.cy) && !this.onMachine(...centre(item)) && this.near(item) &&
            (!previous || !gap && this.near(previous)) };
        state.carry = carry;
      }
      state.previouslyHeld = true;
      carry.hits++;
      carry.owner = person;
      carry.last = item;
      if (this.meaningfulMotion(carry.origin ?? carry.first, item)) carry.moved = true;
      if (item.t - carry.first.t > this.pickupWindow) carry.pickup = false;
      if (carry.pickup && carry.hits >= 2 && carry.moved) {
        const [sx, sy] = centre(carry.first);
        const sourceGap = rackDistance(sx, sy, this.rack);
        const currentGap = rackDistance(...centre(item), this.rack);
        const slotCrossing = carry.origin?.slot != null && item.slot !== carry.origin.slot;
        // A stationary rack item swept by a walking person is common.
        // Require the detected item to move away from its resting area.
        if (currentGap > sourceGap + Math.max(3 * this.pixelScale, size(item) * 0.18) ||
            slotCrossing || (!this.resting(item) && !this.resting(carry.first))) {
          carry.pickup = false;
          this.events.push({ kind: "TAKE", t: carry.first.t, confirmedAt: item.t, trackId: person.trackId, itemId,
            point: centre(carry.origin ?? carry.first), slot: carry.origin?.slot ?? null, slotCrossing });
        }
      }
      return;
    }

    const carry = state.carry;
    if (!this.resting(item)) {
      state.restingSamples = 0;
      state.drop = undefined;
      state.carry = undefined;
      state.onRack = undefined;
      return;
    }
    if (!state.drop && carry && item.t - carry.last.t <= this.step * 1.5) {
      const [, top, , feet] = carry.owner.box;
      const [, y] = centre(item);
      // A placement must be above the feet and observed out of the
      // carrier's box. Visible persistence distinguishes it from a handoff.
      if (!this.onMachine(carry.owner.cx, carry.owner.cy) && this.near(carry.last) && y < feet - Math.min(size(item), 0.13 * (feet - top))) {
        state.drop = { first: item, last: item, hits: 0,
          count: carry.hits >= 2 && (carry.moved || this.meaningfulMotion(carry.last, item)) };
      }
    }
    const drop = state.drop;
    if (drop && (item.t - drop.last.t > this.step * 1.5 || this.meaningfulMotion(drop.first, item))) {
      state.drop = undefined;
      state.carry = undefined;
    } else if (drop) {
      drop.last = item;
      drop.hits++;
      if (drop.hits >= this.settleSamples && carry) {
        if (drop.count) this.events.push({ kind: "RETURN", t: drop.first.t, confirmedAt: item.t, trackId: carry.owner.trackId, itemId,
          point: centre(item), slot: item.slot, slotCrossing: item.slot !== null && carry.last.slot !== item.slot });
        state.drop = undefined;
        state.carry = undefined;
        state.previouslyHeld = false;
      }
    }
    const lastRest = state.onRack;
    state.restingSamples = lastRest && item.t - lastRest.t <= this.step * 1.5 && !this.meaningfulMotion(lastRest, item)
      ? state.restingSamples + 1 : 1;
    if (state.restingSamples >= this.settleSamples) state.previouslyHeld = false;
    state.onRack = item;
  }

  prune(t: number) {
    // Match the equipment tracker's retention window. A detection gap
    // cannot finish a return or reset a known handoff into a new pickup.
    for (const [id, state] of this.items) if (t - state.last.t > 4) this.items.delete(id);
  }
}
