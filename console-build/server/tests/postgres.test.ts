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
