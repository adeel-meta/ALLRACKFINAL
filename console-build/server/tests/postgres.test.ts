import { afterAll, beforeAll, expect, test } from "bun:test";
import { SQL } from "bun";
import { eq } from "drizzle-orm";
import { Actions } from "../src/actions";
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
