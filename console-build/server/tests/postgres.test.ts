import { afterAll, beforeAll, expect, test } from "bun:test";
import { SQL } from "bun";
import { eq, sql } from "drizzle-orm";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Actions } from "../src/actions";
import { finishBackgroundEvents, LIVE_PROPOSAL_NOTE, publishReportActors, storeBackgroundEvent } from "../src/analysisBackground";
import { openConsoleDatabase, schemaStatements } from "../src/postgres";
import * as schema from "../src/schema";
import type { Ctx } from "@hatch/space-sdk";

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test")) {
  throw new Error("TEST_DATABASE_URL must explicitly select a disposable database ending in _test.");
}
let db: Awaited<ReturnType<typeof openConsoleDatabase>>;
let ctx: Ctx;
async function action<K extends keyof typeof Actions>(name: K, args: unknown) {
  const spec = Actions[name];
  return spec.response.parse(await spec.handler(ctx, spec.request.parse(args) as never));
}
beforeAll(async () => {
  const client = new SQL(url);
  await client.unsafe("DROP SCHEMA IF EXISTS operator_console CASCADE");
  for (const statement of schemaStatements) await client.unsafe(statement);
  await client.close();
  db = await openConsoleDatabase(url);
  ctx = { slug: "test", invocationId: "test", spaceDir: "/tmp/allrack-postgres-tests", db: () => db as never,
    invalidateQueries: () => {}, executePrivileged: () => {}, blobs: null };
});
afterAll(async () => { if (db) await db.$client.close(); });

test("saved settings survive seeding and reopening, including 120s grace and LED preference", async () => {
  await action("seedConsole", {});
  const defaults = (await db.select().from(schema.settings))[0]!;
  await action("saveSettings", { ...defaults, graceSeconds: 120, holdSeconds: 7, confidence: 0.33, ledShowMisses: true });
  await action("seedConsole", {});
  const reopened = await openConsoleDatabase(url);
  try {
    const [saved] = await reopened.select().from(schema.settings);
    expect(saved?.graceSeconds).toBe(120);
    expect(saved?.holdSeconds).toBe(7);
    expect(saved?.confidence).toBe(0.33);
    expect(saved?.ledShowMisses).toBe(true);
    expect(saved?.updatedAt).toBeInstanceOf(Date);
  } finally { await reopened.$client.close(); }
  const state = await action("getState", {});
  expect("settings" in state && state.settings?.graceSeconds).toBe(120);
});

test("concurrent retries reuse live event IDs; search and PostgreSQL aggregate decoding work", async () => {
  const request = { requestId: crypto.randomUUID(), videoName: "test.mp4", events: [
    { t: 20, kind: "RETURN", trackId: 1, durationSec: 15, points: 1 },
  ] };
  const results = await Promise.all([action("pushLiveEvents", request), action("pushLiveEvents", request)]);
  expect(results[0]).toEqual(results[1]);
  const rows = await db.select().from(schema.events);
  expect(rows).toHaveLength(1);
  const listed = await action("listEvents", { search: "Live Lab" });
  expect("matched" in listed && listed.matched).toBe(1);
  await action("getState", {}); // response validator rejects accidental PG string counts
});

test("confirming the same event concurrently awards points once and failed review rolls back", async () => {
  const memberResult = await action("addMember", { name: "PG Test", tier: "Standard", zone: "Dumbbell Rack Area" });
  if (!("id" in memberResult)) throw new Error("member missing");
  const [event] = await db.select().from(schema.events);
  await db.update(schema.events).set({ clip: "test.mp4" }).where(eq(schema.events.id, event!.id));
  const review = { eventId: event!.id, memberId: memberResult.id, status: "confirmed" };
  await Promise.all([action("setEventStatus", review), action("setEventStatus", review)]);
  const [member] = await db.select().from(schema.members).where(eq(schema.members.id, memberResult.id));
  expect(member?.pts).toBe(1);
  expect(member?.returns).toBe(1);
  expect(member?.faceEnrolled).toBe(false);
  await action("setEventStatus", { eventId: event!.id, status: "pending" });
  await expect(action("setEventStatus", { ...review, memberId: 999999 })).rejects.toThrow();
  const [unchanged] = await db.select().from(schema.members).where(eq(schema.members.id, memberResult.id));
  expect(unchanged?.pts).toBe(0);
});

test("epoch milliseconds round-trip exactly and identity IDs advance", async () => {
  const at = new Date(1796712345678);
  const rows = await db.insert(schema.members).values({ name: "Timestamp", tier: "Standard", color: "#000", createdAt: at }).returning();
  expect(rows[0]?.createdAt.getTime()).toBe(at.getTime());
  expect(rows[0]?.id).toBeGreaterThan(1);
});

test("saved runs and concurrent evaluation pushes are idempotent", async () => {
  const run = { runKey: crypto.randomUUID(), sourceName: "PG integration", videoName: "test.mp4", rackFull: 150,
    holdSeconds: 7, graceSeconds: 120, sampleCount: 3, durationSec: 30, rawTransitions: 2, heldTransitions: 2,
    scoredPlus: 1, scoredMinus: 0, inconclusive: 0, pending: 0, netPoints: 1,
    events: [{ t: 20, kind: "RETURN", label: "Return", from: 31, to: 32, durationSec: 15, points: 1, scored: true, note: "test" }] };
  const saved = await Promise.all([action("saveLiveRun", run), action("saveLiveRun", run)]);
  expect(saved[0]).toEqual(saved[1]);
  if (!("runId" in saved[0]!)) throw new Error("missing run");
  const pushed = await Promise.all([action("pushEvalEvents", saved[0]), action("pushEvalEvents", saved[0])]);
  expect(pushed.map(p => "created" in p ? p.created : -1).sort()).toEqual([0, 1]);
  const rows = await db.select().from(schema.events);
  expect(rows).toHaveLength(2);
  await action("getState", {});
});

test("confirming a member for an unmatched return preserves zero points", async () => {
  const member = await action("addMember", { name: "Unmatched return test", tier: "Standard", zone: "Dumbbell Rack Area" });
  if (!("id" in member)) throw new Error("member missing");
  const saved = await action("pushLiveEvents", { requestId: crypto.randomUUID(), videoName: "test.mp4", events: [
    { t: 42, kind: "RETURN", trackId: 2, durationSec: null, points: 0 },
  ] });
  if (!("ids" in saved)) throw new Error("event missing");
  const [eventId] = saved.ids;
  await db.update(schema.events).set({ clip: "test.mp4" }).where(eq(schema.events.id, eventId!));
  await action("setEventStatus", { eventId, memberId: member.id, status: "confirmed" });
  const [event] = await db.select().from(schema.events).where(eq(schema.events.id, eventId!));
  const [row] = await db.select().from(schema.members).where(eq(schema.members.id, member.id));
  expect(event?.status).toBe("confirmed");
  expect(event?.pts).toBe(0);
  expect(row?.pts).toBe(0);
  expect(row?.returns).toBe(0);
});

test("a missed pickup debits the taker and a late return credits its actual returner", async () => {
  const taker = await action("addMember", { name: "Pickup member", tier: "Standard", zone: "Dumbbell Rack Area" });
  const returner = await action("addMember", { name: "Return member", tier: "Standard", zone: "Dumbbell Rack Area" });
  if (!("id" in taker && "id" in returner)) throw new Error("member missing");
  const saved = await action("pushLiveEvents", { requestId: crypto.randomUUID(), videoName: "roles.mp4", events: [
    { t: 302, kind: "MISSING", trackId: 7, takeId: 1, durationSec: 300, points: -1 },
    { t: 322, kind: "RETURN", trackId: 8, takeId: 1, durationSec: 320, points: 1 },
  ] });
  if (!("ids" in saved)) throw new Error("events missing");
  const [missingId, returnId] = saved.ids;
  for (const [eventId, memberId] of [[missingId!, taker.id], [returnId!, returner.id]] as const) {
    const [proposal] = await db.update(schema.events).set({ clip: "roles.mp4" })
      .where(eq(schema.events.id, eventId)).returning();
    expect(proposal?.source).toContain("Take #1 in this run");
    await action("setEventStatus", { eventId, memberId, status: "confirmed" });
  }
  const [debited] = await db.select().from(schema.members).where(eq(schema.members.id, taker.id));
  const [credited] = await db.select().from(schema.members).where(eq(schema.members.id, returner.id));
  expect([debited?.pts, debited?.missed, debited?.returns]).toEqual([-1, 1, 0]);
  expect([credited?.pts, credited?.missed, credited?.returns]).toEqual([1, 0, 1]);
});

test("a face suggestion survives a retry but needs explicit member verification", async () => {
  const member = await action("addMember", { name: "Enrolled operator test", tier: "Standard", zone: "Dumbbell Rack Area" });
  if (!("id" in member)) throw new Error("member missing");
  await db.update(schema.members).set({ faceEnrolled: true, photoFront: "front-enrolled.jpg" })
    .where(eq(schema.members.id, member.id));
  const requestId = crypto.randomUUID();
  const event = { t: 57, kind: "RETURN", trackId: 15, takeId: 1, durationSec: 20, points: 1 };
  const original = await action("pushLiveEvents", { requestId, videoName: "suggestion.mp4", events: [event] });
  const refreshed = await action("pushLiveEvents", { requestId, videoName: "suggestion.mp4",
    events: [{ ...event, suggestedMemberId: member.id }] });
  if (!("ids" in original && "ids" in refreshed)) throw new Error("event missing");
  expect(refreshed.ids).toEqual(original.ids);
  const eventId = original.ids[0]!;
  const [pending] = await db.update(schema.events).set({ clip: "suggestion.mp4" })
    .where(eq(schema.events.id, eventId)).returning();
  expect(pending?.suggestedMemberId).toBe(member.id);
  expect(pending?.verifiedMemberId).toBeNull();
  await expect(action("setEventStatus", { eventId, status: "confirmed" })).rejects.toThrow("Select the member");
  await action("setEventStatus", { eventId, memberId: member.id, status: "confirmed" });
  const [confirmed] = await db.select().from(schema.events).where(eq(schema.events.id, eventId));
  const [updated] = await db.select().from(schema.members).where(eq(schema.members.id, member.id));
  expect(confirmed?.verifiedMemberId).toBe(member.id);
  expect(confirmed?.memberName).toBe("Enrolled operator test");
  expect(updated?.pts).toBe(1);
  const later = await action("pushLiveEvents", { requestId: crypto.randomUUID(), videoName: "later.mp4",
    events: [{ ...event, suggestedMemberId: member.id }] });
  if (!("ids" in later)) throw new Error("event missing");
  await action("setMemberRecognition", { id: member.id, enabled: false });
  await action("pushLiveEvents", { requestId: crypto.randomUUID(), videoName: "later.mp4",
    events: [{ ...event, suggestedMemberId: member.id }] });
  const [withdrawn] = await db.select().from(schema.events).where(eq(schema.events.id, later.ids[0]!));
  expect(withdrawn?.suggestedMemberId).toBeNull();
});

test("background evidence attaches before publication and finalizes the same ledger event", async () => {
  const clips = await mkdtemp(join(tmpdir(), "allrack-background-test-"));
  const meta = { runKey: crypto.randomUUID(), videoName: "background-fixture.mp4" };
  const early = { liveKey: "same-source-interaction", kind: "RETURN" as const, t: 15, trackId: 2,
    points: 1, scored: true, clip: "live-abcdef.mp4", windows: [{ start: 10, end: 21 }] };
  const reply = (bytes: string) => new Response(bytes, { headers: { "Content-Length": String(bytes.length) } });
  const events = async () => (await db.select().from(schema.events)).filter(e => e.source.includes(meta.videoName));
  try {
    await expect(storeBackgroundEvent(db, clips, 1000, meta, early, reply("not a video file"), false)).rejects.toThrow("not an MP4");
    expect(await events()).toHaveLength(0);
    await Promise.all([1, 2].map(() => storeBackgroundEvent(db, clips, 1000, meta, early, reply("0000ftyp0000early"), false)));
    const [record] = await events();
    expect(await events()).toHaveLength(1);
    expect(record?.pts).toBe(0);
    expect(record?.status).toBe("pending");
    expect(record?.source).toEndWith(LIVE_PROPOSAL_NOTE);
    expect(await Bun.file(join(clips, record!.clip)).text()).toBe("0000ftyp0000early");
    await expect(action("setEventStatus", { eventId: record!.id, status: "confirmed" })).rejects.toThrow("completed analysis");

    const final = { ...early, identity: "P7", takeId: 6, trackId: 109, appearanceSimilarity: .83, clip: "event-0.mp4", windows: [{ start: 9, end: 24 }] };
    const actor = { ...final, confirmed: true as const };
    await publishReportActors(db, { ...meta, runKey: crypto.randomUUID() }, [actor]);
    expect((await events())[0]?.memberName).toBe("Track 2 · Live Lab");
    await publishReportActors(db, meta, [actor]);
    expect((await events())[0]).toMatchObject({ id: record!.id, memberName: "P7 · Track 109 · Live Lab",
      source: record!.source, pts: 0, status: "pending" });
    expect(await Bun.file(join(clips, record!.clip)).text()).toBe("0000ftyp0000early");
    await expect(action("setEventStatus", { eventId: record!.id, status: "confirmed" })).rejects.toThrow("completed analysis");
    await storeBackgroundEvent(db, clips, 1000, meta, final, reply("0000ftyp0000final"), true);
    await publishReportActors(db, meta, [{ ...actor, identity: "P8" }]);
    const [complete] = await events();
    expect(await events()).toHaveLength(1);
    expect(complete?.id).toBe(record?.id);
    expect(complete?.pts).toBe(1);
    expect(complete?.memberName).toBe("P7 · Track 109 · Live Lab");
    const saved = await action("saveLiveRun", { runKey: meta.runKey, sourceName: meta.videoName,
      videoName: meta.videoName, rackFull: 32, holdSeconds: 10, graceSeconds: 300, sampleCount: 50,
      durationSec: 25, rawTransitions: 0, heldTransitions: 0, scoredPlus: 1, scoredMinus: 0,
      inconclusive: 0, pending: 0, netPoints: 1, events: [] });
    if (!("runId" in saved)) throw new Error("Missing run");
    const search = async (query: string, runId = saved.runId) => {
      const page = await action("listEvents", { search: query, runId });
      if (!("matched" in page)) throw new Error("Missing results");
      expect(page.events).toHaveLength(page.matched);
      return page;
    };
    expect((await search("p7")).events[0]?.runId).toBe(saved.runId);
    expect((await search("T109")).matched).toBe(1);
    expect((await search("Track 10")).matched).toBe(0);
    expect((await search("P7", saved.runId + 1)).matched).toBe(0);
    await db.update(schema.events).set({ memberName: "Track 2 · Live Lab" }).where(eq(schema.events.id, record!.id));
    await storeBackgroundEvent(db, clips, 1000, meta, final, reply("0000ftyp0000retry"), true);
    await storeBackgroundEvent(db, clips, 1000, meta, early, reply("0000ftyp0000early"), false);
    expect((await events())[0]?.memberName).toBe("P7 · Track 109 · Live Lab");
    expect(complete?.source).not.toContain(LIVE_PROPOSAL_NOTE);
    expect(await Bun.file(join(clips, complete!.clip)).text()).toBe("0000ftyp0000final");
    expect(await action("getEventClipSource", { eventId: complete!.id })).toEqual({ videoName: meta.videoName, windows: final.windows });

    const pickup = { ...early, kind: "TAKE" as const, t: 4, liveKey: "matching-pickup", takeId: 6,
      identity: "P7", trackId: 10, actorBox: [.3, .2, .5, .8], actorTime: 4.2,
      windows: [{ start: 2, end: 12 }], clip: "event-1.mp4", points: 0 };
    await storeBackgroundEvent(db, clips, 1000, meta, pickup, reply("0000ftyp0000pickup"), true);
    const activity = await action("getRunActivity", { runId: saved.runId });
    if (!("reviews" in activity)) throw new Error("Missing review data");
    expect(activity.events.map(e => e.type)).toEqual(["take", "return"]);
    expect(activity.events[0]?.box).toEqual(pickup.actorBox);
    expect(activity.events[0]?.offset).toBeCloseTo(2.2);
    expect(activity.events[1]?.similarity).toBe(.83);
    const pair = { runId: saved.runId, pickup: activity.events[0]!.id, returned: record!.id,
      revision: 0, decision: "different", note: "Two different shirts" };
    await expect(action("reviewActorPair", { ...pair, runId: saved.runId+1 })).rejects.toThrow("pending pickup");
    await action("reviewActorPair", pair);
    await expect(action("reviewActorPair", pair)).rejects.toThrow("reviewed elsewhere");
    const result = await action("getRunActivity", { runId: saved.runId });
    if (!("reviews" in result)) throw new Error("Missing review history");
    expect(result.reviews[0]?.decision).toBe("different");
    expect(result.events[1]?.pts).toBe(1);
    await action("reviewActorPair", { ...pair, revision: result.reviews[0]!.id, decision: "reset", note: "Undo" });
    const reset = await action("getRunActivity", { runId: saved.runId });
    expect("reviews" in reset && reset.reviews.map(r => r.decision)).toEqual(["reset", "different"]);

    const interrupted = { ...early, liveKey: "interrupted-interaction", t: 33 };
    await storeBackgroundEvent(db, clips, 1000, meta, interrupted, reply("0000ftyp0000early"), false);
    expect(await action("getRunActivity", { runId: saved.runId })).toMatchObject({ finalizing: true });
    await finishBackgroundEvents(db, meta, new Set());
    const retained = (await events()).find(e => e.timeLabel === "00:33");
    expect(retained?.source).toContain("final confirmation is unavailable");
    expect(retained?.pts).toBe(0);
    expect(await Bun.file(join(clips, retained!.clip)).text()).toBe("0000ftyp0000early");
    await expect(action("setEventStatus", { eventId: retained!.id, status: "confirmed" })).resolves.toEqual({ ok: true });
  } finally {
    await rm(clips, { recursive: true });
  }
});

test("long accepted runs persist more than 20000 samples and 500 events", async () => {
  const saved = await action("saveLiveRun", { runKey: crypto.randomUUID(), sourceName: "long source", videoName: "long.webm",
    rackFull: 32, holdSeconds: 10, graceSeconds: 300, sampleCount: 20001, durationSec: 4000.2,
    rawTransitions: 501, heldTransitions: 501, scoredPlus: 0, scoredMinus: 0, inconclusive: 501, pending: 0, netPoints: 0,
    events: Array.from({ length: 501 }, (_, t) => ({ t, kind: "INCONCLUSIVE", label: "Review", from: 32, to: 32,
      durationSec: null, points: 0, scored: false, note: "fixture" })) });
  expect(saved).toHaveProperty("runId");
});

test("deleting a member clears protected references and retains event history", async () => {
  const member = await action("addMember", { name: "Deletion test", tier: "Standard", zone: "Dumbbell Rack Area" });
  if (!("id" in member)) throw new Error("No member");
  await db.execute(sql`insert into operator_console.events
    (id,time_label,verified_member_id,suggested_member_id,member_name,zone,equip,type,status,pts,conf,dur,created_at)
    values ('EV-DELETE-FIXTURE','00:01',${member.id},${member.id},'Deletion test','rack','dumbbell','take','pending',0,1,'1',0)`);
  await action("deleteMember", { id: member.id });
  const [row] = await db.select().from(schema.events).where(eq(schema.events.id, "EV-DELETE-FIXTURE"));
  expect(row?.verifiedMemberId).toBeNull();
  expect(row?.suggestedMemberId).toBeNull();
  expect(row?.memberName).toBe("Deletion test");
});
