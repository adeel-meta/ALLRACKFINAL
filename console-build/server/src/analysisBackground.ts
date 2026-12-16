import { createHash } from "node:crypto";
import { existsSync, linkSync, renameSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "@hatch/space-sdk";
import { and, eq, sql } from "drizzle-orm";
import type { BunSQLDatabase } from "drizzle-orm/bun-sql";
import * as schema from "./schema";
import { allocateEventIds } from "./eventIds";
import { analysisSummary } from "./analysisSummary";

const WATCH_INTERVAL = 1000;
const JOB_TIMEOUT = 24 * 60 * 60_000;
const RETRY_WINDOW = 2 * 60_000;
export const LIVE_PROPOSAL_NOTE = " · Live evidence; run in progress";

export const backgroundMetadata = z.object({
  runKey: z.string().uuid(),
  videoName: z.string().trim().min(1).max(200),
});
export type BackgroundMetadata = z.infer<typeof backgroundMetadata>;

const videoTime = z.number().min(0).max(86400);
const reportedActor = z.object({
  liveKey: z.string().min(1).max(256),
  confirmed: z.literal(true),
  kind: z.enum(["TAKE", "RETURN"]),
  trackId: z.number().int().nullable(),
  identity: z.string().regex(/^P\d+$/).nullable(),
});
type ReportedActor = z.infer<typeof reportedActor>;
const eventShape = z.object({
  liveKey: z.string().min(1).max(256),
  kind: z.enum(["TAKE", "RETURN", "MISSING"]),
  t: videoTime,
  trackId: z.number().int().nullable().optional(),
  slot: z.number().int().min(0).max(31).nullable().optional(),
  identity: z.string().max(32).nullable().optional(),
  appearanceSimilarity: z.number().min(0).max(1).optional(),
  actorTime: videoTime.optional(),
  actorBox: z.array(z.number().min(0).max(1)).length(4).optional(),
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
  error: z.string().nullable().optional(),
  recoverable: z.boolean().optional(),
});

type Report = {
  frames: unknown[];
  sampleCount?: number;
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

export type BackgroundSave = {
  saving: boolean; runId: number | null; savedEvents: number; error: string | null;
  status: "save_pending" | "saving" | "saved" | "retryable_error" | "supervisor_missing";
};
export type BackgroundCheckpoint = { state: BackgroundSave; revisions: Array<[string, string]> };
export type BackgroundDependencies = {
  get: (path: string) => Promise<Response | null>;
  saveReport: (args: unknown) => Promise<number>;
  publishActors?: (actors: ReportedActor[]) => Promise<void>;
  saveEvent: (event: Event, response: Response, final: boolean) => Promise<void>;
  finishEvents: (keys: ReadonlySet<string>) => Promise<void>;
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
  signal?: AbortSignal;
  initial?: BackgroundCheckpoint;
  checkpoint?: (value: BackgroundCheckpoint) => Promise<void>;
};

const clipClock = (time: number) => `${String(Math.floor(time / 60)).padStart(2, "0")}:${String(Math.floor(time % 60)).padStart(2, "0")}`;
function reportArgs(meta: BackgroundMetadata, config: Record<string, unknown>, report: Report) {
  return {
    runKey: meta.runKey,
    sourceName: `Live Lab · ${meta.videoName} · 00:00–${clipClock(report.duration)}`.slice(0, 200),
    videoName: meta.videoName,
    rackFull: config.rackFull ?? 32, holdSeconds: config.holdSeconds ?? 10, graceSeconds: config.graceSeconds ?? 300,
    sampleCount: report.sampleCount ?? report.frames.length, durationSec: Math.round(report.duration * 10) / 10,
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

export function startBackgroundAnalysis(jobId: string, meta: BackgroundMetadata, config: Record<string, unknown>, deps: BackgroundDependencies) {
  const state: BackgroundSave = { runId: null, savedEvents: 0, ...deps.initial?.state,
    saving: true, error: null, status: "save_pending" };
  const job = `/api/video-analysis/jobs/${jobId}`;
  const done = (async () => {
    const now = deps.now ?? Date.now;
    const expires = now() + JOB_TIMEOUT;
    const revisions = new Map<string, string>(deps.initial?.revisions);
    const wait = deps.wait ?? Bun.sleep;
    let checkpointJson = "";
    const checkpoint = async () => {
      const value = { state: { ...state }, revisions: [...revisions.entries()] };
      const json = JSON.stringify(value);
      if (json === checkpointJson) return;
      await deps.checkpoint?.(value);
      checkpointJson = json;
    };
    let terminalAt: number | undefined;
    let unavailableSince: number | undefined;
    try {
      await checkpoint();
      while (now() < expires) {
        deps.signal?.throwIfAborted();
        let snapshot: z.infer<typeof proposalsShape>;
        try {
          const response = await deps.get(`${job}/proposals`);
          if (response?.status === 404) {
            await response.body?.cancel().catch(() => {});
            await deps.finishEvents(new Set());
            state.error = "The analysis artifacts are unavailable. Previously saved events remain available for review.";
            return;
          }
          snapshot = proposalsShape.parse(await readJson(response));
          unavailableSince = undefined;
        } catch {
          deps.signal?.throwIfAborted();
          unavailableSince ??= now();
          if (now() - unavailableSince >= RETRY_WINDOW) throw new Error("Background analysis status could not be read. Retry saving after the service reconnects.");
          await wait(WATCH_INTERVAL);
          continue;
        }

        const final = snapshot.status === "done";
        const terminal = final || snapshot.status === "failed" || snapshot.status === "cancelled";
        if (terminal) terminalAt ??= now();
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
          if (!event.windows || !event.clip) {
            if (final) failure = "Some final events have no playable evidence clip. Retry evidence generation before saving those events.";
            continue;
          }
          if (!final && (snapshot.status !== "running" || event.kind === "MISSING")) continue;
          const revision = `${snapshot.status}:${event.clip}`;
          if (revisions.get(event.liveKey) === revision) continue;
          try {
            state.status = "saving";
            await checkpoint();
            const clip = await deps.get(`${job}/clips/${event.clip}`);
            if (!clip?.ok) {
              await clip?.body?.cancel().catch(() => {});
              throw new Error("The event clip could not be fetched.");
            }
            await deps.saveEvent(event, clip, final);
            revisions.set(event.liveKey, revision);
            state.savedEvents = revisions.size;
            await checkpoint();
          } catch (error) {
            console.error(`Could not save background event for job ${jobId}`, error);
            failure = "Some event clips could not be saved.";
          }
        }
        if (state.runId == null && (snapshot.reportReady || final)) {
          try {
            state.status = "saving";
            await checkpoint();
            const read = (path: string) => analysisSummary(deps.get, `${job}/${path}`).then(readJson) as Promise<Report>;
            const report = snapshot.reportReady
              ? await read("report").catch(error => { if (final) return read("result"); throw error; })
              : await read("result");
            // The report reconciles actors before the encoder replaces the live clips.
            // Keep the original evidence and scoring locks until finalization.
            if (!terminal && deps.publishActors) {
              const actors = report.events.flatMap(event => {
                const parsed = reportedActor.safeParse(event);
                return parsed.success ? [parsed.data] : [];
              });
              if (actors.length) await deps.publishActors(actors).catch(error =>
                console.error("Could not display report identities before clip finalization", error));
            }
            state.runId = await deps.saveReport(reportArgs(meta, config, report));
            await checkpoint();
          } catch (error) {
            console.error(`Could not save background report for job ${jobId}`, error);
            failure ??= "The analysis report could not be saved.";
          }
        }
        const finalRetryExpired = terminalAt !== undefined && now() - terminalAt >= RETRY_WINDOW;
        if (terminal && (!final || !failure || finalRetryExpired)) {
          try {
            await deps.finishEvents(final ? finalKeys : new Set());
          } catch (error) {
            console.error(`Could not reconcile background events for job ${jobId}`, error);
            failure ??= "The background events could not be finalized.";
          }
        }
        state.error = failure;
        state.status = failure ? "retryable_error" : terminal ? "saving" : "save_pending";
        await checkpoint();
        if (terminal && (!failure || finalRetryExpired)) {
          if (snapshot.status === "failed") {
            state.error = snapshot.error ?? (snapshot.recoverable
              ? "Analysis was interrupted. Retry inference from the retained video; previously saved evidence remains available."
              : "Analysis failed. Previously saved evidence remains available for review.");
          }
          return;
        }
        await wait(WATCH_INTERVAL);
      }
      throw new Error("The background save expired.");
    } catch (error) {
      if (deps.signal?.aborted) return;
      state.error = error instanceof Error ? error.message : "The background save failed.";
      try {
        await deps.finishEvents(new Set());
      } catch (finalizeError) {
        console.error(`Could not clear provisional state for job ${jobId}`, finalizeError);
      }
    } finally {
      state.saving = false;
      state.status = state.error ? "retryable_error" : "saved";
      // A supervisor shutdown leaves its last durable checkpoint resumable.
      if (!deps.signal?.aborted) {
        try { await checkpoint(); }
        catch (error) {
          state.status = "retryable_error";
          state.error = "Could not persist the background save checkpoint. Retry after storage recovers.";
          console.error(`Could not persist background state for job ${jobId}`, error);
        }
      }
    }
  })();
  return { state, done };
}

function remove(path: string | undefined) {
  if (path) try { unlinkSync(path); } catch { /* a successfully moved stage is gone */ }
}

const batchPrefix = (runKey: string) => `background:${runKey}:`;
const batchKey = (runKey: string, eventKey: string) => batchPrefix(runKey) + createHash("sha256").update(eventKey).digest("hex");

function actorLabel(event: Pick<Event, "trackId" | "identity">) {
  return event.trackId == null ? "Person needs review · Live Lab"
    : `${event.identity ? event.identity + " · " : ""}Track ${event.trackId} · Live Lab`;
}

export async function publishReportActors(db: BunSQLDatabase<typeof schema>, meta: BackgroundMetadata, actors: ReportedActor[]) {
  await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(842019)`);
    const labels = actors.map(actor => sql`(${batchKey(meta.runKey, actor.liveKey)}, ${actorLabel(actor)}, ${actor.kind.toLowerCase()})`);
    if (!labels.length) return;
    await tx.execute(sql`
      update operator_console.events e set member_name = a.label
      from operator_console.live_event_batches b
      join (values ${sql.join(labels, sql`, `)}) a(request_id, label, kind) on b.request_id = a.request_id
      where b.ids_json = json_build_array(e.id)::text and e.type = a.kind
        and e.status = 'pending' and e.verified_member_id is null
        and right(e.source, ${LIVE_PROPOSAL_NOTE.length}) = ${LIVE_PROPOSAL_NOTE}
        and b.payload::jsonb->>'final' = 'false'`);
  });
}

/** A proposal becomes visible in the ledger only when its real MP4 is in place. */
export async function storeBackgroundEvent(db: BunSQLDatabase<typeof schema>, clips: string, limit: number,
  meta: BackgroundMetadata, event: Event, response: Response, final: boolean) {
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
      // The provisional actor may change when the full run reconciles identities.
      const memberName = actorLabel(event);
      let id: string;
      let prior: typeof schema.events.$inferSelect | undefined;
      if (batch) {
        [id] = JSON.parse(batch.idsJson) as [string];
        [prior] = await tx.select().from(schema.events).where(eq(schema.events.id, id)).for("update");
        if (!prior || prior.status !== "pending" || prior.verifiedMemberId !== null) return;
        const previous = JSON.parse(batch.payload) as { clip?: string; final?: boolean };
        if (previous.final && !final) return;
        if (previous.final && previous.clip === event.clip && prior.memberName !== memberName) {
          // Retrying a completed run can repair a stale provisional label
          // without replacing the final footage or changing proposed points.
          await tx.update(schema.events).set({ memberName }).where(eq(schema.events.id, id));
        }
        if (previous.final || (previous.clip === event.clip && !final)) {
          const actual = Bun.file(resolve(clips, `${id}.mp4`));
          if (await actual.exists() && actual.size > 0) return;
        }
      } else {
        id = (await allocateEventIds(tx, 1))[0]!;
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
        memberName,
        timeLabel: clipClock(event.t),
        equip: `dumbbell · CAM 04 · Slot ${event.slot != null ? event.slot + 1 : "unknown"}`,
        pts: points, type,
        dur: event.durationSec != null ? `${Math.floor(event.durationSec / 60)} min ${String(Math.floor(event.durationSec % 60)).padStart(2, "0")} s` : "Awaiting return",
        clip: filename, clipStart: windows[0]!.start, clipEnd: windows[windows.length - 1]!.end,
        source: `Live Lab output, pending frame verification · ${meta.videoName}${event.takeId ? ` · Take #${event.takeId} in this run` : ""} · Source excerpts ${windows.map(w => `${clipClock(w.start)}–${clipClock(w.end)}`).join(", ")}${!final ? LIVE_PROPOSAL_NOTE : ""}`,
      };
      const payload = JSON.stringify({ videoName: meta.videoName, liveKey: event.liveKey, clip: event.clip, final,
        takeId: event.takeId, trackId: event.trackId, identity: event.identity, t: event.t,
        actorBox: event.actorBox, actorTime: event.actorTime, appearanceSimilarity: event.appearanceSimilarity,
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
          zone: "Dumbbell Rack Area" });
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
export async function finishBackgroundEvents(db: BunSQLDatabase<typeof schema>, meta: BackgroundMetadata, finalKeys: ReadonlySet<string>) {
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
