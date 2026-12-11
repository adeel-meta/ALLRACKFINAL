import { createHash } from "node:crypto";
import { existsSync, linkSync, renameSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "@hatch/space-sdk";
import { and, eq, sql } from "drizzle-orm";
import type { BunSQLDatabase } from "drizzle-orm/bun-sql";
import * as schema from "./schema";

const WATCH_INTERVAL = 1000;
const JOB_TIMEOUT = 24 * 60 * 60_000;
const RETRY_WINDOW = 2 * 60_000;
export const LIVE_PROPOSAL_NOTE = " · Live evidence; run in progress";

export const backgroundMetadata = z.object({
  runKey: z.string().uuid(),
  videoName: z.string().trim().min(1).max(200),
});
type Metadata = z.infer<typeof backgroundMetadata>;

const videoTime = z.number().min(0).max(86400);
const eventShape = z.object({
  liveKey: z.string().min(1).max(256),
  kind: z.enum(["TAKE", "RETURN", "MISSING"]),
  t: videoTime,
  trackId: z.number().int().nullable().optional(),
  slot: z.number().int().min(0).max(31).nullable().optional(),
  identity: z.string().max(32).nullable().optional(),
  takeId: z.number().int().positive().nullable().optional(),
  carryTime: videoTime.nullable().optional(),
  durationSec: z.number().min(0).max(86400).nullable().optional(),
  points: z.number().int().min(-10).max(10).default(0),
  scored: z.boolean().default(false),
  suggestedMemberId: z.number().int().positive().nullable().optional(),
  windows: z.array(z.object({start: videoTime, end: videoTime}).refine(w => w.start < w.end)).min(1).max(2).optional(),
  clip: z.string().regex(/^(?:live-[a-f0-9]+|event-\d+)\.mp4$/).optional(),
});
type Event = z.infer<typeof eventShape>;
const proposalsShape = z.object({
  status: z.enum(["created", "uploading", "running", "stopping", "done", "failed", "cancelled"]),
  events: z.array(z.unknown()),
  reportReady: z.boolean(),
});

type Report = {
  frames: unknown[];
  duration: number;
  rawTransitions: number;
  heldTransitions: number;
  scoredPlus: number;
  scoredMinus: number;
  inconclusiveCount: number;
  unconfirmedCount: number;
  pendingCount: number;
  netPoints: number;
  events: Array<Pick<Event, "t" | "points" | "durationSec" | "scored"> & { kind: string; label: string; from: number; to: number; note: string }>;
};

export type BackgroundSave = { saving: boolean; runId: number | null; savedEvents: number; error: string | null };
type Dependencies = {
  get: (path: string) => Promise<Response | null>;
  saveReport: (args: unknown) => Promise<number>;
  saveEvent: (event: Event, response: Response, final: boolean) => Promise<void>;
  finishEvents: (keys: ReadonlySet<string>) => Promise<void>;
  wait?: (ms: number) => Promise<void>;
};

const clipClock = (time: number) => `${String(Math.floor(time / 60)).padStart(2, "0")}:${String(Math.floor(time % 60)).padStart(2, "0")}`;
function reportArgs(meta: Metadata, config: Record<string, unknown>, report: Report) {
  return {
    runKey: meta.runKey,
    sourceName: `Live Lab · ${meta.videoName} · 00:00–${clipClock(report.duration)}`.slice(0, 200),
    videoName: meta.videoName,
    rackFull: config.rackFull ?? 32, holdSeconds: config.holdSeconds ?? 10, graceSeconds: config.graceSeconds ?? 300,
    sampleCount: report.frames.length, durationSec: Math.round(report.duration * 10) / 10,
    rawTransitions: report.rawTransitions, heldTransitions: report.heldTransitions,
    scoredPlus: report.scoredPlus, scoredMinus: report.scoredMinus,
    inconclusive: report.inconclusiveCount + report.unconfirmedCount, pending: report.pendingCount,
    netPoints: report.netPoints,
    events: report.events.map(({ t, kind, label, from, to, durationSec, points, scored, note }) =>
      ({ t, kind, label, from, to, durationSec, points, scored, note })),
  };
}

async function readJson(response: Response | null) {
  if (!response?.ok) {
    await response?.body?.cancel().catch(() => {});
    throw new Error("Python analysis status could not be read.");
  }
  return response.json();
}

export function startBackgroundAnalysis(jobId: string, meta: Metadata, config: Record<string, unknown>, deps: Dependencies) {
  const state: BackgroundSave = { saving: true, runId: null, savedEvents: 0, error: null };
  const job = `/api/video-analysis/jobs/${jobId}`;
  const done = (async () => {
    const expires = Date.now() + JOB_TIMEOUT;
    const revisions = new Map<string, string>();
    const wait = deps.wait ?? Bun.sleep;
    let terminalAt: number | undefined;
    let unavailableSince: number | undefined;
    try {
      while (Date.now() < expires) {
        let snapshot: z.infer<typeof proposalsShape>;
        try {
          const response = await deps.get(`${job}/proposals`);
          if (response?.status === 404) {
            await response.body?.cancel().catch(() => {});
            await deps.finishEvents(new Set());
            state.error = null;
            return;
          }
          snapshot = proposalsShape.parse(await readJson(response));
          unavailableSince = undefined;
        } catch {
          unavailableSince ??= Date.now();
          if (Date.now() - unavailableSince >= RETRY_WINDOW) throw new Error("Background analysis status could not be read.");
          await wait(WATCH_INTERVAL);
          continue;
        }

        const final = snapshot.status === "done";
        const terminal = final || snapshot.status === "failed" || snapshot.status === "cancelled";
        if (terminal) terminalAt ??= Date.now();
        let failure: string | null = null;
        const finalKeys = new Set<string>();
        for (const item of snapshot.events) {
          const parsed = eventShape.safeParse(item);
          if (!parsed.success) {
            failure = "A proposed event was invalid and could not be saved.";
            continue;
          }
          const event = parsed.data;
          finalKeys.add(event.liveKey);
          if (!event.windows || !event.clip) continue;
          if (!final && (snapshot.status !== "running" || event.kind === "MISSING")) continue;
          const revision = `${snapshot.status}:${event.clip}`;
          if (revisions.get(event.liveKey) === revision) continue;
          try {
            const clip = await deps.get(`${job}/clips/${event.clip}`);
            if (!clip?.ok) {
              await clip?.body?.cancel().catch(() => {});
              throw new Error("The event clip could not be fetched.");
            }
            await deps.saveEvent(event, clip, final);
            revisions.set(event.liveKey, revision);
            state.savedEvents = revisions.size;
          } catch (error) {
            console.error(`Could not save background event for job ${jobId}`, error);
            failure = "Some event clips could not be saved.";
          }
        }
        if (state.runId == null && (snapshot.reportReady || final)) {
          try {
            const read = (path: string) => deps.get(`${job}/${path}`).then(readJson) as Promise<Report>;
            const report = snapshot.reportReady
              ? await read("report").catch(error => { if (final) return read("result"); throw error; })
              : await read("result");
            state.runId = await deps.saveReport(reportArgs(meta, config, report));
          } catch (error) {
            console.error(`Could not save background report for job ${jobId}`, error);
            failure ??= "The analysis report could not be saved.";
          }
        }
        const finalRetryExpired = terminalAt !== undefined && Date.now() - terminalAt >= RETRY_WINDOW;
        if (terminal && (!final || !failure || finalRetryExpired)) {
          try {
            await deps.finishEvents(final ? finalKeys : new Set());
          } catch (error) {
            console.error(`Could not reconcile background events for job ${jobId}`, error);
            failure ??= "The background events could not be finalized.";
          }
        }
        state.error = failure;
        if (terminal && (!failure || finalRetryExpired)) return;
        await wait(WATCH_INTERVAL);
      }
      throw new Error("The background save expired.");
    } catch (error) {
      state.error = error instanceof Error ? error.message : "The background save failed.";
      try {
        await deps.finishEvents(new Set());
      } catch (finalizeError) {
        console.error(`Could not clear provisional state for job ${jobId}`, finalizeError);
      }
    } finally {
      state.saving = false;
    }
  })();
  return { state, done };
}

function remove(path: string | undefined) {
  if (path) try { unlinkSync(path); } catch { /* a successfully moved stage is gone */ }
}

const batchPrefix = (runKey: string) => `background:${runKey}:`;
const batchKey = (runKey: string, eventKey: string) => batchPrefix(runKey) + createHash("sha256").update(eventKey).digest("hex");

/** A proposal becomes visible in the ledger only when its real MP4 is in place. */
export async function storeBackgroundEvent(db: BunSQLDatabase<typeof schema>, clips: string, limit: number,
  meta: Metadata, event: Event, response: Response, final: boolean) {
  const length = Number(response.headers.get("content-length"));
  if (!Number.isSafeInteger(length) || length < 12 || length > limit) {
    await response.body?.cancel().catch(() => {});
    throw new Error("The clip did not declare a usable size.");
  }
  if (!event.clip || !event.windows?.length) throw new Error("No source video is attached to this proposal.");
  const windows = event.windows;
  const stage = resolve(clips, `.${crypto.randomUUID()}.upload`);
  let path: string | undefined;
  let backup: string | undefined;
  let moved = false;
  try {
    if (await Bun.write(stage, response) !== length) throw new Error("The event video transfer was incomplete.");
    const signature = new Uint8Array(await Bun.file(stage).slice(4, 8).arrayBuffer());
    if (String.fromCharCode(...signature) !== "ftyp") throw new Error("The analysis clip is not an MP4.");
    await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(842019)`);
      const requestId = batchKey(meta.runKey, event.liveKey);
      const [batch] = await tx.select().from(schema.liveEventBatches)
        .where(eq(schema.liveEventBatches.requestId, requestId)).limit(1);
      let id: string;
      let prior: typeof schema.events.$inferSelect | undefined;
      if (batch) {
        [id] = JSON.parse(batch.idsJson) as [string];
        [prior] = await tx.select().from(schema.events).where(eq(schema.events.id, id)).for("update");
        if (!prior || prior.status !== "pending" || prior.verifiedMemberId !== null) return;
        const previous = JSON.parse(batch.payload) as { clip?: string; final?: boolean };
        if (previous.final || (previous.clip === event.clip && !final)) {
          const actual = Bun.file(resolve(clips, `${id}.mp4`));
          if (await actual.exists() && actual.size > 0) return;
        }
      } else {
        const [highest] = await tx.select({ number: sql<string | null>`max(case
          when ${schema.events.id} ~ '^EV-[0-9]{1,12}$' then substring(${schema.events.id} from 4)::bigint end)`
        }).from(schema.events);
        id = `EV-${Math.max(2481, Number(highest?.number ?? 0)) + 1}`;
      }
      const filename = `${id}.mp4`;
      path = resolve(clips, filename);
      if (existsSync(path)) {
        backup = `${stage}.old`;
        linkSync(path, backup);
      }
      renameSync(stage, path);
      moved = true;
      const type: "take" | "return" | "missing" = event.kind === "TAKE" ? "take" : event.kind === "RETURN" ? "return" : "missing";
      const points = final && event.kind !== "TAKE" && event.scored ? event.points : 0;
      const update = {
        timeLabel: clipClock(event.t),
        equip: `dumbbell · CAM 04 · Slot ${event.slot != null ? event.slot + 1 : "unknown"}`,
        pts: points, type,
        dur: event.durationSec != null ? `${Math.floor(event.durationSec / 60)} min ${String(Math.floor(event.durationSec % 60)).padStart(2, "0")} s` : "Awaiting return",
        clip: filename, clipStart: windows[0]!.start, clipEnd: windows[windows.length - 1]!.end,
        source: `Live Lab output, pending frame verification · ${meta.videoName}${event.takeId ? ` · Take #${event.takeId} in this run` : ""} · Source excerpts ${windows.map(w => `${clipClock(w.start)}–${clipClock(w.end)}`).join(", ")}${!final ? LIVE_PROPOSAL_NOTE : ""}`,
      };
      const payload = JSON.stringify({ videoName: meta.videoName, liveKey: event.liveKey, clip: event.clip, final,
        events: [{ windows, clipStart: update.clipStart, clipEnd: update.clipEnd }] });
      const candidate = final && event.trackId != null && event.suggestedMemberId != null
        ? (await tx.select().from(schema.members).where(and(eq(schema.members.id, event.suggestedMemberId),
          eq(schema.members.faceEnrolled, true), eq(schema.members.trackAcross, true), eq(schema.members.scoringEnabled, true))).for("share"))[0]
        : undefined;
      const suggestedMemberId = candidate && (candidate.photoFront || candidate.photoRight || candidate.photoLeft) ? candidate.id : null;
      if (prior) {
        await tx.update(schema.events).set({ ...update, suggestedMemberId }).where(eq(schema.events.id, id));
        await tx.update(schema.liveEventBatches).set({ payload }).where(eq(schema.liveEventBatches.requestId, requestId));
      } else {
        await tx.insert(schema.events).values({ ...update, id, suggestedMemberId, status: "pending", conf: 0, img: "",
          zone: "Dumbbell Rack Area", memberName: event.trackId == null ? "Person needs review · Live Lab"
            : `${event.identity ? event.identity + " · " : ""}Track ${event.trackId} · Live Lab` });
        await tx.insert(schema.liveEventBatches).values({ requestId, payload, idsJson: JSON.stringify([id]) });
      }
    });
  } catch (error) {
    if (moved && path) {
      if (backup) {
        renameSync(backup, path);
        backup = undefined;
      } else remove(path);
    }
    throw error;
  } finally {
    remove(stage);
    remove(backup);
  }
}

/** Keep footage for manual review if a provisional event disappears from the final analysis. */
export async function finishBackgroundEvents(db: BunSQLDatabase<typeof schema>, meta: Metadata, finalKeys: ReadonlySet<string>) {
  await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(842019)`);
    const prefix = batchPrefix(meta.runKey);
    const batches = await tx.select().from(schema.liveEventBatches)
      .where(sql`left(${schema.liveEventBatches.requestId}, ${prefix.length}) = ${prefix}`);
    for (const batch of batches) {
      const payload = JSON.parse(batch.payload) as { liveKey: string; final?: boolean; unmatched?: boolean };
      if (payload.final || payload.unmatched) continue;
      const [id] = JSON.parse(batch.idsJson) as [string];
      const note = finalKeys.has(payload.liveKey)
        ? " · Only the initial source excerpt was saved; review before scoring"
        : " · Live proposal needs review; final confirmation is unavailable";
      await tx.update(schema.events).set({ pts: 0,
        source: sql`replace(${schema.events.source}, ${LIVE_PROPOSAL_NOTE}, ${note})`,
      }).where(and(eq(schema.events.id, id), eq(schema.events.status, "pending")));
      await tx.update(schema.liveEventBatches).set({ payload: JSON.stringify({ ...payload, unmatched: true }) })
        .where(eq(schema.liveEventBatches.requestId, batch.requestId));
    }
  });
}
