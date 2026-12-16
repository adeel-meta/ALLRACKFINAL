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
import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import type { BunSQLDatabase } from "drizzle-orm/bun-sql";
import * as schema from "./schema";
import { runEngine, type Sample } from "./engine";
import { VERIFIED_SEGMENT } from "./data/verifiedSegment";
import { LONG_SEGMENT } from "./data/longSegment";
import { retryPortraitCleanup } from "./memberCleanup";
import { allocateEventIds } from "./eventIds";
import { actorReviewActions } from "./actorReview";
import { LIVE_PROPOSAL_NOTE } from "./analysisBackground";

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
  ledShowMisses: z.boolean().default(false),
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
  photoFront: z.string(),
  photoRight: z.string(),
  photoLeft: z.string(),
  trackAcross: z.boolean(),
  scoringEnabled: z.boolean(),
  showOnLed: z.boolean(),
});

const eventShape = z.object({
  id: z.string(),
  timeLabel: z.string(),
  verifiedMemberId: z.number().nullable(),
  suggestedMemberId: z.number().nullable(),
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

type DailyEntry = z.infer<typeof dailyShape>;

function formatDayLabel(key: string): string {
  const parts = key.split("-").map(Number);
  const y = parts[0] ?? 0;
  const m = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  return new Date(y, m - 1, day).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function dayStatusLabel(events: number, plus: number, minus: number): string {
  const scored = plus + minus;
  if (events <= 0) return "Quiet";
  if (events >= 180) return "Busy";
  if (scored && plus / scored >= 0.78) return "Peak day";
  if (events <= 145) return "Quiet";
  return "Normal";
}

function buildDailyRollup(rows: Array<{ day: string; events: number; plus: number; minus: number }>): DailyEntry[] {
  return rows.map(bucket => {
      const scored = bucket.plus + bucket.minus;
      return {
        dateLabel: formatDayLabel(bucket.day),
        events: bucket.events,
        plus: bucket.plus,
        minus: bucket.minus,
        rate: scored ? Math.round((1000 * bucket.plus) / scored) / 10 : 0,
        status: dayStatusLabel(bucket.events, bucket.plus, bucket.minus),
      };
    });
}

function eventView(e: typeof schema.events.$inferSelect) {
  return ({
      id: e.id,
      timeLabel: e.timeLabel,
      verifiedMemberId: e.verifiedMemberId ?? null,
      suggestedMemberId: e.suggestedMemberId ?? null,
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
    });
}

const ledgerSummary = z.object({
  total: z.number(), plus: z.number(), minus: z.number(), pending: z.number(), escalated: z.number(),
  zones: z.array(z.object({ name: z.string(), events: z.number(), open: z.number(), pct: z.number() })),
});

const stateResponse = z.object({
  seeded: z.boolean(),
  settings: settingsShape.nullable(),
  members: z.array(memberShape),
  events: z.array(eventShape),
  ledger: ledgerSummary,
  daily: z.array(dailyShape),
  evalRuns: z.array(evalRunSummaryShape),
});

const okResponse = z.object({ ok: z.literal(true) });

async function loadState(ctx: Ctx, compact: boolean): Promise<z.infer<typeof stateResponse>> {
  const db = ctx.db<BunSQLDatabase<typeof schema>>();
  const eventsQuery = db.select().from(schema.events).orderBy(desc(schema.events.createdAt), desc(schema.events.id)).$dynamic();
  if (compact) eventsQuery.limit(24);
  // Preserve the application's local-day convention even when the DB uses UTC.
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const day = sql<string>`to_char(timezone(${timezone}, to_timestamp(${schema.events.createdAt} / 1000.0)), 'YYYY-MM-DD')`;
  const [sRows, mRows, eRows, rollupRows, rRows, zoneRows] = await Promise.all([
    db.select().from(schema.settings),
    db.select().from(schema.members).orderBy(desc(schema.members.pts)),
    eventsQuery,
    db.select({
      day,
      events: count(),
      plus: sql<number>`count(*) filter (where ${schema.events.status} = 'confirmed' and ${schema.events.pts} > 0)`.mapWith(Number),
      minus: sql<number>`count(*) filter (where ${schema.events.status} = 'confirmed' and ${schema.events.pts} < 0)`.mapWith(Number),
    }).from(schema.events).groupBy(sql`1`).orderBy(sql`1 desc`),
    db.select().from(schema.evalRuns).orderBy(desc(schema.evalRuns.id)).limit(12),
    db.select({
      name: schema.events.zone,
      total: count(),
      plus: sql<number>`count(case when ${schema.events.pts} > 0 and ${schema.events.status} = 'confirmed' then 1 end)`.mapWith(Number),
      minus: sql<number>`count(case when ${schema.events.pts} < 0 and ${schema.events.status} = 'confirmed' then 1 end)`.mapWith(Number),
      pending: sql<number>`count(case when ${schema.events.status} = 'pending' then 1 end)`.mapWith(Number),
      escalated: sql<number>`count(case when ${schema.events.status} = 'escalated' then 1 end)`.mapWith(Number),
    }).from(schema.events).groupBy(schema.events.zone),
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
          ledShowMisses: s.ledShowMisses,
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
      photoFront: m.photoFront,
      photoRight: m.photoRight,
      photoLeft: m.photoLeft,
      trackAcross: m.trackAcross,
      scoringEnabled: m.scoringEnabled,
      showOnLed: m.showOnLed,
    })),
    events: eRows.map(eventView),
    ledger: {
      total: zoneRows.reduce((sum, row) => sum + row.total, 0),
      plus: zoneRows.reduce((sum, row) => sum + row.plus, 0),
      minus: zoneRows.reduce((sum, row) => sum + row.minus, 0),
      pending: zoneRows.reduce((sum, row) => sum + row.pending, 0),
      escalated: zoneRows.reduce((sum, row) => sum + row.escalated, 0),
      zones: zoneRows.map(row => ({
        name: row.name, events: row.total, open: row.pending + row.escalated,
        pct: (row.plus + row.minus) ? 100 * row.plus / (row.plus + row.minus) : 0,
      })),
    },
    daily: buildDailyRollup(rollupRows),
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
  ...actorReviewActions,
  getState: defineAction({
    description: "Loads console settings, members, history, ledger summary and recent runs.",
    request: z.object({ compact: z.boolean().default(false) }),
    response: stateResponse,
    async handler(ctx, args) {
      return loadState(ctx, args.compact);
    },
  }),

  listEvents: defineAction({
    description: "Searches the entire event ledger and returns a page.",
    request: z.object({
      offset: z.number().int().min(0).default(0),
      limit: z.number().int().min(1).max(200).default(50),
      search: z.string().trim().max(160).default(""),
      runId: z.number().int().positive().optional(),
      type: eventShape.shape.type.optional(),
      status: eventShape.shape.status.optional(),
    }),
    response: z.object({ events: z.array(eventShape.extend({ runId: z.number().nullable() })), matched: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<BunSQLDatabase<typeof schema>>();
      const e = schema.events;
      // Each background batch contains one event. Its run key, unlike a
      // filename or P label, distinguishes repeated analyses of the same file.
      const batch = schema.liveEventBatches;
      const run = schema.evalRuns;
      const batchMatch = sql`${batch.requestId} like 'background:%' and ${batch.idsJson} = json_build_array(${e.id})::text`;
      const runMatch = eq(run.runKey, sql`split_part(${batch.requestId}, ':', 2)`);
      const token = /^(p|t|track\s*)([0-9]+)$/i.exec(args.search);
      const label = token && (token[1]!.toLowerCase() === "p" ? "P" : "Track ") + token[2];
      const where = and(
        args.runId ? eq(run.id, args.runId) : undefined,
        args.type ? eq(e.type, args.type) : undefined,
        args.status ? eq(e.status, args.status) : undefined,
        label ? sql`lower(${label}) = any(string_to_array(lower(${e.memberName}), ' · '))`
          : args.search ? sql`strpos(lower(${e.memberName} || ' ' || ${e.equip} || ' ' || ${e.zone} || ' ' || ${e.id}), ${args.search.toLowerCase()}) > 0` : undefined,
      );
      const totals = db.select({ value: count() }).from(e);
      const matched = (await (args.runId ? totals.innerJoin(batch, batchMatch).innerJoin(run, runMatch) : totals)
        .where(where))[0]?.value ?? 0;
      const rows = await db.select({ event: e, runId: run.id }).from(e)
        .leftJoin(batch, batchMatch).leftJoin(run, runMatch)
        .where(where).orderBy(desc(e.createdAt), desc(e.id)).limit(args.limit).offset(args.offset);
      return { events: rows.map(({ event, runId }) => ({ ...eventView(event), runId })), matched };
    },
  }),

  getEventClipSource: defineAction({
    description: "Returns the original source and recorded evidence windows for an existing Lab event.",
    request: z.object({ eventId: z.string().regex(/^EV-\d+$/) }),
    response: z.object({
      videoName: z.string(),
      windows: z.array(z.object({ start: z.number(), end: z.number() })).min(1).max(2),
    }),
    async handler(ctx, args) {
      const db = ctx.db<BunSQLDatabase<typeof schema>>();
      const [event] = await db.select().from(schema.events).where(eq(schema.events.id, args.eventId)).limit(1);
      if (!event) throw new Error("Event was not found.");
      const batches = await db.select().from(schema.liveEventBatches)
        .where(sql`${schema.liveEventBatches.idsJson}::jsonb @> ${JSON.stringify([args.eventId])}::jsonb`).limit(1);
      for (const batch of batches) {
        const ids = JSON.parse(batch.idsJson) as string[];
        const index = ids.indexOf(args.eventId);
        if (index < 0) continue;
        const payload = z.object({ videoName: z.string().min(1), events: z.array(z.object({
          windows: z.array(z.object({ start: z.number(), end: z.number() })).min(1).max(2).optional(),
          clipStart: z.number().optional(), clipEnd: z.number().optional(),
        })) }).parse(JSON.parse(batch.payload));
        const saved = payload.events[index];
        const start = saved?.clipStart ?? event.clipStart;
        const end = saved?.clipEnd ?? event.clipEnd;
        const windows = saved?.windows ?? (start != null && end != null ? [{ start, end }] : []);
        if (!windows.length || windows.some(w => w.start < 0 || w.end <= w.start || w.end > 86400)) {
          throw new Error("The saved event has no usable source interval.");
        }
        return { videoName: payload.videoName, windows };
      }
      const legacyName = /^Live Lab output, pending frame verification · (.+?)(?: · Take #| · carrying | · Source excerpts | · Matching pickup unresolved|$)/.exec(event.source)?.[1];
      if (legacyName && event.clipStart != null && event.clipEnd != null && event.clipStart >= 0 && event.clipEnd > event.clipStart) {
        return { videoName: legacyName, windows: [{ start: event.clipStart, end: event.clipEnd }] };
      }
      throw new Error("The original video reference is unavailable for this event.");
    },
  }),

  seedConsole: defineAction({
    description: "Initializes the console rules without adding sample data. No-op when data already exists.",
    request: z.object({}),
    response: z.object({ seeded: z.boolean() }),
    async handler(ctx) {
      const db = ctx.db<BunSQLDatabase<typeof schema>>();
      const existing = await db.select().from(schema.settings);
      if (existing.length > 0) {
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
      }).onConflictDoNothing({ target: schema.settings.id });
      ctx.invalidateQueries();
      return { seeded: true };
    },
  }),

  saveSettings: defineAction({
    description: "Saves the equipment rules and policies; the Evaluation page uses these same values as its run defaults.",
    request: settingsShape.extend({
      graceSeconds: z.number().int().min(10).max(900),
      holdSeconds: z.number().int().min(0).max(60),
      rackFull: z.number().int().min(1).max(200),
      confidence: z.number().min(0.01).max(1),
      ptsPlus: z.literal(1),
      ptsMinus: z.literal(-1),
      borrowWindowSeconds: z.number().int().min(10).max(86400),
      digestTime: z.string().trim().max(5),
      digestEmail: z.string().trim().max(120),
      scoringMode: z.string().trim().max(40),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<BunSQLDatabase<typeof schema>>();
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
      const db = ctx.db<BunSQLDatabase<typeof schema>>();
      const countRows = await db.select({ id: schema.members.id }).from(schema.members);
      const color = MEMBER_COLORS[countRows.length % MEMBER_COLORS.length] ?? "#68779a";
      const inserted = await db
        .insert(schema.members)
        .values({ ...args, faceEnrolled: false, color, pts: 0, returns: 0, missed: 0, recoveries: 0, rate: 0 })
        .returning({ id: schema.members.id });
      const row = inserted[0];
      if (!row) throw new Error("addMember: insert returned no rows");
      ctx.invalidateQueries();
      return { id: row.id, name: args.name };
    },
  }),

  setMemberRecognition: defineAction({
    description: "Updates whether a member's enrolled portraits can suggest an identity across visits.",
    request: z.object({ id: z.number().int().positive(), enabled: z.boolean() }),
    response: okResponse,
    async handler(ctx, { id, enabled }) {
      const db = ctx.db<BunSQLDatabase<typeof schema>>();
      await db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(842019)`);
        const [member] = await tx.update(schema.members).set({ trackAcross: enabled })
          .where(eq(schema.members.id, id)).returning({ id: schema.members.id });
        if (!member) throw new Error("Member not found.");
        if (!enabled) {
          await tx.update(schema.events).set({ suggestedMemberId: null }).where(and(
            eq(schema.events.suggestedMemberId, id), eq(schema.events.status, "pending"),
          ));
        }
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  deleteMember: defineAction({
    description: "Removes a member from scoring and deletes their stored portraits. Past events keep the member name but no longer link to this profile.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true), id: z.number() }),
    async handler(ctx, { id }) {
      const db = ctx.db<BunSQLDatabase<typeof schema>>();
      await db.transaction(async tx => {
        // Match confirmation/insertion lock order; FK SET NULL preserves the
        // historical event names while preventing dangling member references.
        await tx.execute(sql`select pg_advisory_xact_lock(842019)`);
        const [member] = await tx.delete(schema.members).where(eq(schema.members.id, id)).returning({ id: schema.members.id });
        if (member) await tx.insert(schema.portraitCleanup).values({ memberId: id }).onConflictDoNothing();
      });
      await retryPortraitCleanup(db, ctx.spaceDir).catch(error => console.error("Portrait cleanup will retry", error));
      ctx.invalidateQueries();
      return { ok: true as const, id };
    },
  }),

  setEventStatus: defineAction({
    description: "Confirms or escalates a compliance event; the change is reflected on the Dashboard, Events page and audit ledger.",
    request: z.object({
      eventId: z.string().min(1).max(20),
      memberId: z.number().int().positive().optional(),
      status: z.enum(["pending", "confirmed", "escalated"]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<BunSQLDatabase<typeof schema>>();
      await db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(842019)`);
        const [event] = await tx.select().from(schema.events).where(eq(schema.events.id, args.eventId)).limit(1).for("update");
        if (!event) throw new Error("Event was not found.");
        if (event.status === args.status) return;
        const confirm = args.status === "confirmed";
        if (confirm && event.status !== "pending") {
          throw new Error("This event was already reviewed. Refresh the Event Log.");
        }
        if (confirm && event.source.endsWith(LIVE_PROPOSAL_NOTE)) {
          throw new Error("The clip is available, but confirmation needs the completed analysis.");
        }
        if (confirm && event.source.startsWith("Live Lab") && !event.clip) {
          throw new Error("Review the saved video before confirming.");
        }
        const memberId = confirm ? args.memberId ?? event.verifiedMemberId : event.verifiedMemberId;
        const needsVerifiedMember = confirm && event.source.startsWith("Live Lab") && event.pts !== 0;
        if (needsVerifiedMember && !memberId) {
          throw new Error("Select the member you verified on the footage, or escalate for review.");
        }
        const ledgerPts = event.pts;
        let verifiedName: string | undefined;
        if (memberId && (confirm || event.status === "confirmed")) {
          const [member] = await tx.select().from(schema.members).where(eq(schema.members.id, memberId)).limit(1).for("update");
          if (!member || (confirm && !member.scoringEnabled)) throw new Error("This member is unavailable for scoring.");
          if (confirm) verifiedName = member.name;
          const direction = confirm ? 1 : -1;
          const returns = member.returns + (ledgerPts > 0 ? direction : 0);
          const missed = member.missed + (ledgerPts < 0 ? direction : 0);
          await tx.update(schema.members).set({ pts: member.pts + direction * ledgerPts, returns, missed,
            rate: returns + missed ? Math.round(100 * returns / (returns + missed)) : 0
          }).where(eq(schema.members.id, memberId));
        }
        const [changed] = await tx.update(schema.events).set({
          status: args.status,
          verifiedMemberId: memberId,
          memberName: verifiedName,
        }).where(and(eq(schema.events.id, args.eventId), eq(schema.events.status, event.status)))
          .returning({ id: schema.events.id });
        if (!changed) throw new Error("This event was updated elsewhere. Refresh the Event Log.");
      });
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
      rackFull: z.number().int().min(1).max(200),
      holdSeconds: z.number().min(0).max(60),
      graceSeconds: z.number().int().min(10).max(900),
      ptsPlus: z.literal(1),
      ptsMinus: z.literal(-1),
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
      const db = ctx.db<BunSQLDatabase<typeof schema>>();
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
      const db = ctx.db<BunSQLDatabase<typeof schema>>();
      const result = await db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(842019)`);
        const runs = await tx
          .select()
          .from(schema.evalRuns)
          .where(eq(schema.evalRuns.id, args.runId));
        const run = runs[0];
        if (!run) throw new Error("Evaluation run not found");
        if (run.pushed) return { created: 0 };
        const evts = JSON.parse(run.eventsJson) as Array<z.infer<typeof evalEventShape>>;
        const scored = evts.filter((e) => e.scored);
        const eventIds = await allocateEventIds(tx, scored.length);
        const now = Date.now();
        let created = 0;
        for (const e of scored) {
          const mm = Math.floor(e.t / 60);
          const ss = Math.floor(e.t % 60);
          await tx.insert(schema.events).values({
            id: eventIds[created]!,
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
        await tx
          .update(schema.evalRuns)
          .set({ pushed: true })
          .where(eq(schema.evalRuns.id, args.runId));
        return { created };
      });
      ctx.invalidateQueries();
      return result;
    },
  }),

  saveLiveRun: defineAction({
    description: "Stores a canonical Python analysis summary so it remains available in Previous Runs.",
    request: z.object({
      runKey: z.string().uuid(),
      sourceName: z.string().trim().min(1).max(200),
      videoName: z.string().trim().max(200).default(""),
      rackFull: z.number().int().min(1).max(200),
      holdSeconds: z.number().min(0).max(60),
      graceSeconds: z.number().int().min(10).max(900),
      sampleCount: z.number().int().min(0).max(86400 * 5),
      durationSec: z.number().min(0).max(86400),
      rawTransitions: z.number().int().min(0).max(86400 * 5 * 32),
      heldTransitions: z.number().int().min(0).max(86400 * 5 * 32),
      scoredPlus: z.number().int().min(0).max(86400 * 5),
      scoredMinus: z.number().int().min(0).max(86400 * 5),
      inconclusive: z.number().int().min(0).max(86400 * 5),
      pending: z.number().int().min(0).max(86400 * 5),
      netPoints: z.number().int().min(-86400 * 5).max(86400 * 5),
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
      })).max(86400 * 5),
    }),
    response: z.object({ runId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<BunSQLDatabase<typeof schema>>();
      const [existing] = await db.select({ id: schema.evalRuns.id }).from(schema.evalRuns)
        .where(eq(schema.evalRuns.runKey, args.runKey)).limit(1);
      if (existing) return { runId: existing.id };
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
      try {
        const inserted = await db
          .insert(schema.evalRuns)
          .values({
            runKey: args.runKey,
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
      } catch (error) {
        const [again] = await db.select({ id: schema.evalRuns.id }).from(schema.evalRuns)
          .where(eq(schema.evalRuns.runKey, args.runKey)).limit(1);
        if (again) return { runId: again.id };
        throw error;
      }
    },
  }),

  pushLiveEvents: defineAction({
    description: "Saves Lab TAKE, RETURN and MISSING proposals for review. Retrying a request reuses its event IDs.",
    request: z.object({
      requestId: z.string().uuid(),
      videoName: z.string().trim().max(200).default(""),
      events: z.array(z.object({
        t: z.number().min(0).max(86400),
        kind: z.enum(["TAKE", "RETURN", "MISSING"]),
        trackId: z.number().int().nullable(),
        identity: z.string().trim().max(12).nullable().default(null),
        suggestedMemberId: z.number().int().positive().optional(),
        takeId: z.number().int().positive().optional(),
        durationSec: z.number().nullable(),
        points: z.number().int().min(-10).max(10),
        slot: z.number().int().min(0).max(31).nullable().optional(),
        carryTime: z.number().min(0).max(86400).nullable().optional(),
        equipment: z.enum(["dumbbell", "barbell"]).optional(),
        windows: z.array(z.object({ start: z.number().min(0).max(86400), end: z.number().min(0).max(86400) })).min(1).max(2).optional(),
        clipStart: z.number().min(0).max(86400).optional(),
        clipEnd: z.number().min(0).max(86400).optional(),
      })).min(1).max(200),
    }),
    response: z.object({ created: z.number(), ids: z.array(z.string()) }),
    async handler(ctx, args) {
      const db = ctx.db<BunSQLDatabase<typeof schema>>();
      const payload = JSON.stringify({
        videoName: args.videoName, events: args.events.map(({ suggestedMemberId, ...event }) => event),
      });
      const ids = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(842019)`);
        const candidates = [...new Set(args.events.flatMap(event => event.suggestedMemberId ? [event.suggestedMemberId] : []))];
        const enrolled = candidates.length ? await tx.select().from(schema.members).where(and(
          inArray(schema.members.id, candidates), eq(schema.members.faceEnrolled, true),
          eq(schema.members.trackAcross, true), eq(schema.members.scoringEnabled, true),
        )).for("share") : [];
        const allowed = new Set(enrolled.filter(m => m.photoFront || m.photoRight || m.photoLeft).map(m => m.id));
        const suggestionFor = (index: number) => {
          const member = args.events[index]?.suggestedMemberId;
          return member && allowed.has(member) && args.events[index]?.trackId !== null ? member : null;
        };
        const saveSuggestions = async (saved: string[]) => {
          for (const [index, id] of saved.entries()) {
            const suggestedMemberId = suggestionFor(index);
            if (suggestedMemberId !== null) {
              await tx.update(schema.events).set({ suggestedMemberId })
                .where(and(eq(schema.events.id, id), eq(schema.events.status, "pending")));
            }
          }
          return saved;
        };
        const [byId] = await tx.select().from(schema.liveEventBatches)
          .where(eq(schema.liveEventBatches.requestId, args.requestId)).limit(1);
        if (byId) {
          if (byId.payload !== payload) throw new Error("This save request belongs to different events.");
          return saveSuggestions(JSON.parse(byId.idsJson) as string[]);
        }
        const [byPayload] = await tx.select().from(schema.liveEventBatches)
          .where(and(sql`md5(${schema.liveEventBatches.payload}) = md5(${payload})`, eq(schema.liveEventBatches.payload, payload))).limit(1);
        if (byPayload) {
          await tx.insert(schema.liveEventBatches).values({
            requestId: args.requestId, payload, idsJson: byPayload.idsJson,
          });
          return saveSuggestions(JSON.parse(byPayload.idsJson) as string[]);
        }
        const eventIds = await allocateEventIds(tx, args.events.length);
        const savedIds: string[] = [];
        for (const [index, event] of args.events.entries()) {
          const id = eventIds[index]!;
          const clock = (time: number) => `${String(Math.floor(time / 60)).padStart(2, "0")}:${String(Math.floor(time % 60)).padStart(2, "0")}`;
          await tx.insert(schema.events).values({
            id,
            suggestedMemberId: suggestionFor(index),
            timeLabel: clock(event.t),
            memberName: event.trackId === null ? "Person needs review · Live Lab"
              : `${event.identity ? event.identity + " · " : ""}Track ${event.trackId} · Live Lab`,
            zone: "Dumbbell Rack Area",
            equip: `${event.equipment ?? "Equipment"} · CAM 04 · Slot ${event.slot != null ? event.slot + 1 : "unknown"}`,
            type: event.kind === "TAKE" ? "take" : event.kind === "RETURN" ? "return" : "missing",
            status: "pending",
            pts: event.kind === "TAKE" ? 0 : event.points,
            conf: 0,
            dur: event.durationSec != null
              ? `${Math.floor(event.durationSec / 60)} min ${String(Math.floor(event.durationSec % 60)).padStart(2, "0")} s`
              : "Awaiting return",
            img: "",
            clip: "",
            clipStart: event.clipStart ?? null,
            clipEnd: event.clipEnd ?? null,
            source: `Live Lab output, pending frame verification · ${args.videoName}${event.takeId ? ` · Take #${event.takeId} in this run` : ""}${event.carryTime != null ? ` · carrying ${event.kind === "RETURN" ? "STOP" : "START"} at ${clock(event.carryTime)}` : ""}${event.windows ? " · Source excerpts " + event.windows.map(w => clock(w.start) + "–" + clock(w.end)).join(", ") : ""}${event.kind === "RETURN" && event.points === 0 ? " · Matching pickup unresolved" : ""}`,
            createdAt: new Date(Date.now() + savedIds.length),
          });
          savedIds.push(id);
        }
        await tx.insert(schema.liveEventBatches).values({
          requestId: args.requestId, payload, idsJson: JSON.stringify(savedIds),
        });
        return savedIds;
      });
      ctx.invalidateQueries();
      return { created: ids.length, ids };
    },
  }),
} satisfies ActionsModule;
