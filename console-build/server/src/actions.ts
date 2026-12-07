// Actions for the ALL Rack Operator Console.
// One shared store backs every screen: settings saved here are the defaults
// the Evaluation page runs with; events confirmed here move the Dashboard
// KPIs and the LED leaderboard; scored Evaluation events pushed here land in
// the same ledger as live pipeline events.

import {
defineAction,
z,
type ActionsModule,
type Ctx,
} from "@hatch/space-sdk";
import { asc, desc, eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import * as schema from "./schema";
import { runEngine, type Sample } from "./engine";
import { VERIFIED_SEGMENT } from "./data/verifiedSegment";
import { LONG_SEGMENT } from "./data/longSegment";

const settingsShape = z.object({
  graceSeconds: z.number(),
  holdSeconds: z.number(),
  rackFull: z.number(),
  confidence: z.number(),
  ptsPlus: z.number(),
  ptsMinus: z.number(),
  borrowWindowSeconds: z.number(),
  digestTime: z.string(),
  digestEmail: z.string(),
  scoringMode: z.string(),
});

const memberShape = z.object({
  id: z.number(),
  name: z.string(),
  tier: z.string(),
  color: z.string(),
  pts: z.number(),
  returns: z.number(),
  missed: z.number(),
  recoveries: z.number(),
  rate: z.number(),
  phone: z.string(),
  email: z.string(),
  memberSince: z.string(),
  zone: z.string(),
  faceEnrolled: z.boolean(),
  trackAcross: z.boolean(),
  scoringEnabled: z.boolean(),
  showOnLed: z.boolean(),
});

const eventShape = z.object({
  id: z.string(),
  timeLabel: z.string(),
  memberName: z.string(),
  zone: z.string(),
  equip: z.string(),
  type: z.enum(["take", "return", "missing", "restored"]),
  status: z.enum(["pending", "confirmed", "escalated"]),
  pts: z.number(),
  conf: z.number(),
  dur: z.string(),
  img: z.string(),
  clip: z.string(),
  clipStart: z.number().nullable(),
  clipEnd: z.number().nullable(),
  source: z.string(),
});

const dailyShape = z.object({
  dateLabel: z.string(),
  events: z.number(),
  plus: z.number(),
  minus: z.number(),
  rate: z.number(),
  status: z.string(),
});

const evalEventShape = z.object({
  t: z.number(),
  kind: z.enum(["return", "missing", "inconclusive", "pending"]),
  label: z.string(),
  from: z.number(),
  to: z.number(),
  durationSec: z.number().nullable(),
  points: z.number(),
  scored: z.boolean(),
  note: z.string(),
});

const evalRunSummaryShape = z.object({
  id: z.number(),
  sourceName: z.string(),
  videoName: z.string(),
  rackFull: z.number(),
  holdSeconds: z.number(),
  graceSeconds: z.number(),
  sampleCount: z.number(),
  scoredPlus: z.number(),
  scoredMinus: z.number(),
  inconclusive: z.number(),
  pending: z.number(),
  netPoints: z.number(),
  pushed: z.boolean(),
  createdAt: z.string(),
});

const stateResponse = z.object({
  seeded: z.boolean(),
  settings: settingsShape.nullable(),
  members: z.array(memberShape),
  events: z.array(eventShape),
  daily: z.array(dailyShape),
  evalRuns: z.array(evalRunSummaryShape),
});

const okResponse = z.object({ ok: z.literal(true) });

async function loadState(ctx: Ctx): Promise<z.infer<typeof stateResponse>> {
  const db = ctx.db<typeof schema>();
  // One-time rules migration (user rule, 2026-11-30): consoles seeded
  // under the old 120s grace move to the agreed 300s grace. This runs
  // here, on the state load itself, because the same check inside
  // seedConsole could never fire for an already-seeded console — the
  // client only calls seedConsole when nothing is seeded yet — so
  // seeded consoles kept showing the old 120s value (the operator's
  // "I'm still getting the old one" report; their stored row was
  // still 120 after the fix that was supposed to migrate it). Only
  // the untouched 120 default is migrated; any other stored value
  // is the operator's own and is left alone.
  const pre = await db.select().from(schema.settings);
  const s0 = pre[0];
  if (s0 && s0.graceSeconds === 120) {
    await db
      .update(schema.settings)
      .set({ graceSeconds: 300, updatedAt: new Date() })
      .where(eq(schema.settings.id, s0.id));
  }
  const [sRows, mRows, eRows, dRows, rRows] = await Promise.all([
    db.select().from(schema.settings),
    db.select().from(schema.members).orderBy(desc(schema.members.pts)),
    db.select().from(schema.events).orderBy(desc(schema.events.createdAt)),
    db.select().from(schema.dailyLogs).orderBy(desc(schema.dailyLogs.id)),
    db.select().from(schema.evalRuns).orderBy(desc(schema.evalRuns.id)).limit(12),
  ]);
  const s = sRows[0];
  return {
    seeded: !!s,
    settings: s
      ? {
          graceSeconds: s.graceSeconds,
          holdSeconds: s.holdSeconds,
          rackFull: s.rackFull,
          confidence: s.confidence,
          ptsPlus: s.ptsPlus,
          ptsMinus: s.ptsMinus,
          borrowWindowSeconds: s.borrowWindowSeconds,
          digestTime: s.digestTime,
          digestEmail: s.digestEmail,
          scoringMode: s.scoringMode,
        }
      : null,
    members: mRows.map((m) => ({
      id: m.id,
      name: m.name,
      tier: m.tier,
      color: m.color,
      pts: m.pts,
      returns: m.returns,
      missed: m.missed,
      recoveries: m.recoveries,
      rate: m.rate,
      phone: m.phone,
      email: m.email,
      memberSince: m.memberSince,
      zone: m.zone,
      faceEnrolled: m.faceEnrolled,
      trackAcross: m.trackAcross,
      scoringEnabled: m.scoringEnabled,
      showOnLed: m.showOnLed,
    })),
    events: eRows.map((e) => ({
      id: e.id,
      timeLabel: e.timeLabel,
      memberName: e.memberName,
      zone: e.zone,
      equip: e.equip,
      type: e.type,
      status: e.status,
      pts: e.pts,
      conf: e.conf,
      dur: e.dur,
      img: e.img,
      clip: e.clip ?? "",
      clipStart: e.clipStart ?? null,
      clipEnd: e.clipEnd ?? null,
      source: e.source,
    })),
    daily: dRows.map((d) => ({
      dateLabel: d.dateLabel,
      events: d.events,
      plus: d.plus,
      minus: d.minus,
      rate: d.rate,
      status: d.status,
    })),
    evalRuns: rRows.map((r) => ({
      id: r.id,
      sourceName: r.sourceName,
      videoName: r.videoName,
      rackFull: r.rackFull,
      holdSeconds: r.holdSeconds,
      graceSeconds: r.graceSeconds,
      sampleCount: r.sampleCount,
      scoredPlus: r.scoredPlus,
      scoredMinus: r.scoredMinus,
      inconclusive: r.inconclusive,
      pending: r.pending,
      netPoints: r.netPoints,
      pushed: r.pushed,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

const MEMBER_COLORS = [
  "#1e4fe0", "#0e9594", "#7c5cd6", "#e07b1e", "#0da678",
  "#c2497c", "#4a6fa5", "#8a6d1e", "#5b8c5a", "#a5542e",
];

export const Actions = {
  getState: defineAction({
    description: "Loads the full console state: settings, members, events, daily history and recent evaluation runs.",
    request: z.object({}),
    response: stateResponse,
    async handler(ctx) {
      return loadState(ctx);
    },
  }),

  seedConsole: defineAction({
    description: "Initializes the console rules without adding sample data. No-op when data already exists.",
    request: z.object({}),
    response: z.object({ seeded: z.boolean() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const existing = await db.select().from(schema.settings);
      if (existing.length > 0) {
        // One-time rules migration (user rule, 2026-11-30): consoles
        // seeded under the old 120s grace move to the agreed 300s
        // grace. Only the untouched 120 default is migrated — a
        // value the operator deliberately changed is left alone.
        const s = existing[0];
        if (s && s.graceSeconds === 120) {
          await db
            .update(schema.settings)
            .set({ graceSeconds: 300, updatedAt: new Date() })
            .where(eq(schema.settings.id, s.id));
          ctx.invalidateQueries();
        }
        return { seeded: false };
      }
      const now = Date.now();
      await db.insert(schema.settings).values({
        id: 1,
        // Live rules from the ALL Rack backend config (backend/settings.json),
        // updated to the user's 2026-11-30 rule: +1 to whoever re-racks
        // (no time limit) / −1 to the taker at a 300s grace — the Figma's
        // 180s / +5 labels were samples.
        graceSeconds: 300,
        holdSeconds: 10,
        rackFull: 32,
        confidence: 0.25,
        ptsPlus: 1,
        ptsMinus: -1,
        borrowWindowSeconds: 300,
        digestTime: "06:00",
        digestEmail: "ops@apexfitness.com",
        scoringMode: "Incentive-Only",
        updatedAt: new Date(now),
      });
      ctx.invalidateQueries();
      return { seeded: true };
    },
  }),

  saveSettings: defineAction({
    description: "Saves the equipment rules and policies; the Evaluation page uses these same values as its run defaults.",
    request: settingsShape.extend({
      graceSeconds: z.number().int().min(10).max(900),
      holdSeconds: z.number().int().min(0).max(60),
      rackFull: z.number().int().min(4).max(120),
      confidence: z.number().min(0.05).max(0.95),
      ptsPlus: z.number().int().min(0).max(10),
      ptsMinus: z.number().int().min(-10).max(0),
      borrowWindowSeconds: z.number().int().min(30).max(1800),
      digestTime: z.string().trim().max(5),
      digestEmail: z.string().trim().max(120),
      scoringMode: z.string().trim().max(40),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .insert(schema.settings)
        .values({ id: 1, ...args, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: schema.settings.id,
          set: { ...args, updatedAt: new Date() },
        });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  addMember: defineAction({
    description: "Enrolls a new gym member for compliance scoring; they start at 0 points and appear on the LED leaderboard.",
    request: z.object({
      name: z.string().trim().min(1).max(80),
      tier: z.enum(["Standard", "Premium", "Student", "Off-Peak"]),
      phone: z.string().trim().max(30).default(""),
      email: z.string().trim().max(120).default(""),
      memberSince: z.string().trim().max(10).default(""),
      zone: z.enum([
        "Dumbbell Rack Area",
        "Barbell & Plate Area",
        "Leg Press & Cable Area",
      ]),
      faceEnrolled: z.boolean().default(true),
      trackAcross: z.boolean().default(true),
      scoringEnabled: z.boolean().default(true),
      showOnLed: z.boolean().default(true),
    }),
    response: z.object({ id: z.number(), name: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const countRows = await db.select({ id: schema.members.id }).from(schema.members);
      const color = MEMBER_COLORS[countRows.length % MEMBER_COLORS.length] ?? "#68779a";
      const inserted = await db
        .insert(schema.members)
        .values({ ...args, color, pts: 0, returns: 0, missed: 0, recoveries: 0, rate: 0 })
        .returning({ id: schema.members.id });
      const row = inserted[0];
      if (!row) throw new Error("addMember: insert returned no rows");
      ctx.invalidateQueries();
      return { id: row.id, name: args.name };
    },
  }),

  setEventStatus: defineAction({
    description: "Confirms or escalates a compliance event; the change is reflected on the Dashboard, Events page and audit ledger.",
    request: z.object({
      eventId: z.string().min(1).max(20),
      status: z.enum(["pending", "confirmed", "escalated"]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<BunSQLiteDatabase<typeof schema>>();
      const event = db.select().from(schema.events).where(eq(schema.events.id, args.eventId)).get();
      if (!event) throw new Error("Event was not found.");
      if (args.status === "confirmed" && event.source.startsWith("Live Lab") && !event.clip) {
        throw new Error("Save and review this event's video before confirming it.");
      }
      await db
        .update(schema.events)
        .set({ status: args.status })
        .where(eq(schema.events.id, args.eventId));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  getEvalSamples: defineAction({
    description: "Returns a built-in CAM 04 test segment of real per-frame detector output: 'verified' (fixed pipeline run, 3 Nov, minutes 23–24) or 'long' (the busy 6-minute stretch, minutes 20–26, pre-fix detector output).",
    request: z.object({
      segment: z.enum(["verified", "long"]).default("verified"),
    }),
    response: z.object({
      name: z.string(),
      clipStartSec: z.number(),
      sampleFps: z.number(),
      samples: z.array(z.object({ t: z.number(), c: z.number() })),
      raw: z.array(z.number()),
    }),
    async handler(_ctx, args) {
      const seg = args.segment === "long" ? LONG_SEGMENT : VERIFIED_SEGMENT;
      return {
        name: seg.name,
        clipStartSec: seg.clipStartSec,
        sampleFps: seg.sampleFps,
        samples: seg.samples as Sample[],
        raw: seg.raw,
      };
    },
  }),

  runEvaluation: defineAction({
    description: "Runs the fixed scoring engine (clamp, flicker hold, grace scoring) server-side over a per-frame rack-count series and stores the run.",
    request: z.object({
      sourceName: z.string().trim().min(1).max(200),
      videoName: z.string().trim().max(200).default(""),
      samples: z
        .array(z.object({ t: z.number().min(0), c: z.number().int().min(0).max(500) }))
        .min(2)
        .max(20000),
      rawCounts: z.array(z.number().int().min(0).max(500)).max(20000).optional(),
      rackFull: z.number().int().min(4).max(120),
      holdSeconds: z.number().min(0).max(60),
      graceSeconds: z.number().int().min(10).max(900),
      ptsPlus: z.number().int().min(0).max(10),
      ptsMinus: z.number().int().min(-10).max(0),
    }),
    response: z.object({
      runId: z.number(),
      events: z.array(evalEventShape),
      held: z.array(z.object({ t: z.number(), c: z.number() })),
      log: z.array(z.string()),
      rawTransitions: z.number(),
      heldTransitions: z.number(),
      suppressed: z.number(),
      clamped: z.number(),
      scoredPlus: z.number(),
      scoredMinus: z.number(),
      inconclusive: z.number(),
      pending: z.number(),
      netPoints: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const result = runEngine(args.samples, {
        rackFull: args.rackFull,
        holdSeconds: args.holdSeconds,
        graceSeconds: args.graceSeconds,
        ptsPlus: args.ptsPlus,
        ptsMinus: args.ptsMinus,
      });
      // When the caller also has the raw (unsmoothed) detector counts, report
      // flicker against those — that is the honest before/after of the fix.
      let rawTransitions = result.rawTransitions;
      if (args.rawCounts && args.rawCounts.length === args.samples.length) {
        rawTransitions = 0;
        for (let i = 1; i < args.rawCounts.length; i++) {
          if (args.rawCounts[i] !== args.rawCounts[i - 1]) rawTransitions += 1;
        }
      }
      const suppressed = Math.max(0, rawTransitions - result.heldTransitions);
      // Keep the log consistent with the raw-count flicker figures above.
      const log = result.log.map((line) =>
        line.startsWith("Hold filter")
          ? `Hold filter (${args.holdSeconds}s): ${rawTransitions} raw level change(s) → ${result.heldTransitions} held transition(s); ${suppressed} flicker change(s) suppressed.`
          : line,
      );
      const firstT = args.samples[0]?.t ?? 0;
      const lastT = args.samples[args.samples.length - 1]?.t ?? firstT;
      const inserted = await db
        .insert(schema.evalRuns)
        .values({
          sourceName: args.sourceName,
          videoName: args.videoName,
          rackFull: args.rackFull,
          holdSeconds: args.holdSeconds,
          graceSeconds: args.graceSeconds,
          sampleCount: args.samples.length,
          durationSec: Math.round((lastT - firstT) * 10) / 10,
          rawTransitions,
          heldTransitions: result.heldTransitions,
          suppressed,
          clamped: result.clamped,
          scoredPlus: result.scoredPlus,
          scoredMinus: result.scoredMinus,
          inconclusive: result.inconclusive,
          pending: result.pending,
          netPoints: result.netPoints,
          eventsJson: JSON.stringify(result.events),
          pushed: false,
        })
        .returning({ id: schema.evalRuns.id });
      const row = inserted[0];
      if (!row) throw new Error("runEvaluation: insert returned no rows");
      ctx.invalidateQueries();
      return {
        runId: row.id,
        events: result.events,
        held: result.held,
        log,
        rawTransitions,
        heldTransitions: result.heldTransitions,
        suppressed,
        clamped: result.clamped,
        scoredPlus: result.scoredPlus,
        scoredMinus: result.scoredMinus,
        inconclusive: result.inconclusive,
        pending: result.pending,
        netPoints: result.netPoints,
      };
    },
  }),

  pushEvalEvents: defineAction({
    description: "Pushes a stored evaluation run's scored events into the shared events ledger as Pending, ready for operator confirmation.",
    request: z.object({ runId: z.number().int().positive() }),
    response: z.object({ created: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const runs = await db
        .select()
        .from(schema.evalRuns)
        .where(eq(schema.evalRuns.id, args.runId));
      const run = runs[0];
      if (!run) throw new Error("Evaluation run not found");
      if (run.pushed) return { created: 0 };
      const evts = JSON.parse(run.eventsJson) as Array<z.infer<typeof evalEventShape>>;
      const scored = evts.filter((e) => e.scored);
      const existing = await db
        .select({ id: schema.events.id })
        .from(schema.events)
        .orderBy(asc(schema.events.id));
      let maxNum = 2481;
      for (const r of existing) {
        const n = Number(r.id.replace("EV-", ""));
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
      const now = Date.now();
      let created = 0;
      for (const e of scored) {
        maxNum += 1;
        const mm = Math.floor(e.t / 60);
        const ss = Math.floor(e.t % 60);
        await db.insert(schema.events).values({
          id: `EV-${maxNum}`,
          timeLabel: `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`,
          memberName: "Unattributed (eval)",
          zone: "Dumbbell Rack Area",
          equip: "Dumbbell · CAM 04",
          type: e.kind === "return" ? "return" : "missing",
          status: "pending",
          pts: e.points,
          conf: 0.25,
          dur:
            e.durationSec != null
              ? `${Math.floor(e.durationSec / 60)} min ${String(e.durationSec % 60).padStart(2, "0")} s`
              : "grace expired",
          img: "rack-closeup",
          source: `evaluation run #${run.id}`,
          createdAt: new Date(now + created * 1000),
        });
        created += 1;
      }
      await db
        .update(schema.evalRuns)
        .set({ pushed: true })
        .where(eq(schema.evalRuns.id, args.runId));
      ctx.invalidateQueries();
      return { created };
    },
  }),

  saveLiveRun: defineAction({
    description: "Stores a Live Model Lab browser run (real cam04cctv-v1 inference in the browser, mirrored pipeline) so it appears in Previous Runs alongside server evaluation runs.",
    request: z.object({
      sourceName: z.string().trim().min(1).max(200),
      videoName: z.string().trim().max(200).default(""),
      rackFull: z.number().int().min(4).max(120),
      holdSeconds: z.number().min(0).max(60),
      graceSeconds: z.number().int().min(10).max(900),
      sampleCount: z.number().int().min(0).max(20000),
      durationSec: z.number().min(0).max(86400),
      rawTransitions: z.number().int().min(0).max(100000),
      heldTransitions: z.number().int().min(0).max(100000),
      scoredPlus: z.number().int().min(0).max(10000),
      scoredMinus: z.number().int().min(0).max(10000),
      inconclusive: z.number().int().min(0).max(10000),
      pending: z.number().int().min(0).max(10000),
      netPoints: z.number().int().min(-10000).max(10000),
      events: z.array(z.object({
        t: z.number().min(0),
        kind: z.string().max(30),
        label: z.string().max(120),
        from: z.number(),
        to: z.number(),
        durationSec: z.number().nullable(),
        points: z.number(),
        scored: z.boolean(),
        note: z.string().max(1000),
      })).max(500),
    }),
    response: z.object({ runId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const suppressed = Math.max(0, args.rawTransitions - args.heldTransitions);
      const mapped = args.events.map((e) => ({
        t: e.t,
        kind: e.kind === "RETURN" ? "return" as const
          : e.kind === "MISSING" ? "missing" as const
          : e.kind === "PENDING" || e.kind === "TAKE" ? "pending" as const
          : "inconclusive" as const,
        label: e.label,
        from: e.from,
        to: e.to,
        durationSec: e.durationSec,
        points: e.points,
        scored: e.scored,
        note: e.note,
      }));
      const inserted = await db
        .insert(schema.evalRuns)
        .values({
          sourceName: args.sourceName,
          videoName: args.videoName,
          rackFull: args.rackFull,
          holdSeconds: args.holdSeconds,
          graceSeconds: args.graceSeconds,
          sampleCount: args.sampleCount,
          durationSec: args.durationSec,
          rawTransitions: args.rawTransitions,
          heldTransitions: args.heldTransitions,
          suppressed,
          clamped: 0,
          scoredPlus: args.scoredPlus,
          scoredMinus: args.scoredMinus,
          inconclusive: args.inconclusive,
          pending: args.pending,
          netPoints: args.netPoints,
          eventsJson: JSON.stringify(mapped),
          pushed: false,
        })
        .returning({ id: schema.evalRuns.id });
      const row = inserted[0];
      if (!row) throw new Error("saveLiveRun: insert returned no rows");
      ctx.invalidateQueries();
      return { runId: row.id };
    },
  }),

  pushLiveEvents: defineAction({
    description: "Saves Lab TAKE, RETURN and MISSING proposals for review. Retrying a request reuses its event IDs.",
    request: z.object({
      requestId: z.string().uuid().optional(),
      videoName: z.string().trim().max(200).default(""),
      events: z.array(z.object({
        t: z.number().min(0).max(86400),
        kind: z.enum(["TAKE", "RETURN", "MISSING"]),
        trackId: z.number().int().nullable(),
        identity: z.string().trim().max(12).nullable().default(null),
        durationSec: z.number().nullable(),
        points: z.number().int().min(-10).max(10),
        slot: z.number().int().min(0).nullable().optional(),
        carryTime: z.number().min(0).max(86400).nullable().optional(),
        clipStart: z.number().min(0).max(86400).optional(),
        clipEnd: z.number().min(0).max(86400).optional(),
      })).min(1).max(200),
    }),
    response: z.object({ created: z.number(), ids: z.array(z.string()) }),
    async handler(ctx, args) {
      const db = ctx.db<BunSQLiteDatabase<typeof schema>>();
      const payload = JSON.stringify({ videoName: args.videoName, events: args.events });
      const ids = db.transaction((tx) => {
        if (args.requestId) {
          const batch = tx.select().from(schema.liveEventBatches)
            .where(eq(schema.liveEventBatches.requestId, args.requestId)).get();
          if (batch) {
            if (batch.payload !== payload) throw new Error("This save request belongs to different events.");
            return JSON.parse(batch.idsJson) as string[];
          }
        }
        const existing = tx.select({ id: schema.events.id }).from(schema.events).all();
        let maxNum = 2481;
        for (const row of existing) {
          const number = Number(row.id.replace("EV-", ""));
          if (Number.isFinite(number)) maxNum = Math.max(maxNum, number);
        }
        const savedIds: string[] = [];
        for (const event of args.events) {
          const id = `EV-${++maxNum}`;
          const clock = (time: number) => `${String(Math.floor(time / 60)).padStart(2, "0")}:${String(Math.floor(time % 60)).padStart(2, "0")}`;
          tx.insert(schema.events).values({
            id,
            timeLabel: clock(event.t),
            memberName: event.trackId === null ? "Unattributed (live lab)"
              : `${event.identity ? event.identity + " · " : ""}Track ${event.trackId} · Live Lab`,
            zone: "Dumbbell Rack Area",
            equip: `Equipment · CAM 04${event.slot != null ? ` · Slot ${event.slot}` : ""}`,
            type: event.kind === "TAKE" ? "take" : event.kind === "RETURN" ? "return" : "missing",
            status: "pending",
            pts: event.kind === "TAKE" ? 0 : event.points,
            conf: 0.4,
            dur: event.durationSec != null
              ? `${Math.floor(event.durationSec / 60)} min ${String(Math.floor(event.durationSec % 60)).padStart(2, "0")} s`
              : "Awaiting return",
            img: "",
            clip: "",
            clipStart: event.clipStart ?? null,
            clipEnd: event.clipEnd ?? null,
            source: `Live Lab output, pending frame verification · ${args.videoName}${event.carryTime != null ? ` · carrying ${event.kind === "RETURN" ? "STOP" : "START"} at ${clock(event.carryTime)}` : ""}`,
            createdAt: new Date(Date.now() + savedIds.length),
          }).run();
          savedIds.push(id);
        }
        if (args.requestId) {
          tx.insert(schema.liveEventBatches).values({
            requestId: args.requestId, payload, idsJson: JSON.stringify(savedIds),
          }).run();
        }
        return savedIds;
      }, { behavior: "immediate" });
      ctx.invalidateQueries();
      return { created: ids.length, ids };
    },
  }),
} satisfies ActionsModule;
