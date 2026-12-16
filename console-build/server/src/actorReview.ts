import { defineAction, z } from "@hatch/space-sdk";
import { sql } from "drizzle-orm";
import type { BunSQLDatabase } from "drizzle-orm/bun-sql";
import type * as schema from "./schema";

type Database = BunSQLDatabase<typeof schema>;
const runId = z.number().int().positive();
const decision = z.enum(["same", "different", "reset"]);
const entry = z.object({
  id: z.string(), type: z.enum(["take", "return"]), status: z.string(), timeLabel: z.string(), pts: z.number(),
  takeId: z.number().int().positive().nullable(), label: z.string(), identity: z.string().nullable(),
  time: z.number(), clip: z.string(), offset: z.number(), box: z.array(z.number()).length(4).nullable(),
  similarity: z.number().nullable(),
});
const review = z.object({
  id: z.number(), pickup: z.string(), returned: z.string(), decision, note: z.string(), at: z.number(),
});

async function activity(db: Pick<Database, "execute">, id: number) {
  // Read beyond the ledger page. The immutable run key and final batch
  // establish provenance even when two uploads have identical filenames.
  const rows = await db.execute(sql`
    select e.id, e.type, e.status, e.time_label, e.member_name, e.pts, e.clip, e.clip_start, e.source, b.payload
    from operator_console.eval_runs r
    join operator_console.live_event_batches b on split_part(b.request_id, ':', 2) = r.run_key
      and b.request_id like 'background:%'
    join operator_console.events e on b.ids_json = json_build_array(e.id)::text
    where r.id = ${id} and e.type in ('take', 'return')`);
  const batches = rows.map(row => ({ row, meta: JSON.parse(String(row.payload)) }));
  const finalizing = batches.some(({ meta }) => !meta.final && !meta.unmatched);
  const events = batches.filter(({ meta }) => meta.final === true).map(({ row, meta }) => {
    const label = String(row.member_name);
    const [minutes, seconds] = String(row.time_label).split(":").map(Number);
    // Older completed batches predate structured track and contact metadata.
    const time = meta.t ?? (minutes! * 60 + seconds!);
    const take = / · Take #(\d+) in this run(?: · |$)/.exec(String(row.source));
    return entry.parse({ id: row.id, type: row.type, status: row.status, timeLabel: row.time_label,
      pts: row.pts, takeId: meta.takeId ?? (take ? Number(take[1]) : null), label,
      identity: meta.identity ?? /^(P\d+) · Track /.exec(label)?.[1] ?? null,
      time, clip: row.clip, offset: Math.max(0, (meta.actorTime ?? time) - Number(row.clip_start ?? time)),
      box: meta.actorBox ?? null, similarity: meta.appearanceSimilarity ?? null });
  }).sort((a,b) => a.time - b.time);
  const log = await db.execute(sql`
    select a.* from operator_console.actor_reviews a
    join operator_console.live_event_batches b on b.ids_json = json_build_array(a.pickup_id)::text
      and b.request_id like 'background:%'
    join operator_console.eval_runs r on r.run_key = split_part(b.request_id, ':', 2)
    where r.id = ${id} order by a.id desc`);
  return { events, finalizing, reviews: log.map(row => review.parse({ id: row.id, pickup: row.pickup_id,
    returned: row.return_id, decision: row.decision, note: row.note, at: Number(row.created_at) })) };
}

export const actorReviewActions = {
  getRunActivity: defineAction({
    description: "Shows final pickup and return evidence and operator decisions for one run.",
    request: z.object({ runId }),
    response: z.object({ events: z.array(entry), finalizing: z.boolean(), reviews: z.array(review) }),
    async handler(ctx, args) { return activity(ctx.db<Database>(), args.runId); },
  }),
  reviewActorPair: defineAction({
    description: "Record a review of the two actors. Scores and verified members are unchanged.",
    request: z.object({ runId, pickup: z.string(), returned: z.string(), decision,
      note: z.string().trim().min(1).max(300), revision: z.number().int().nonnegative() }),
    response: z.object({ saved: z.boolean() }),
    async handler(ctx, args) {
      return ctx.db<Database>().transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(842019)`);
        await tx.execute(sql`select id from operator_console.events
          where id in (${args.pickup}, ${args.returned}) order by id for update`);
        const { events, reviews } = await activity(tx, args.runId);
        const pickup = events.find(e => e.id === args.pickup && e.type === "take");
        const returned = events.find(e => e.id === args.returned && e.type === "return");
        if (!pickup?.takeId || pickup.takeId !== returned?.takeId || !pickup.clip || !returned.clip ||
            pickup.status !== "pending" || returned.status !== "pending" ||
            events.filter(e => e.takeId === pickup.takeId).length !== 2)
          throw new Error("Select one pending pickup and its matching return with both clips available.");
        const previous = reviews.find(r => r.pickup === args.pickup && r.returned === args.returned);
        if ((previous?.id ?? 0) !== args.revision) throw new Error("This pair was reviewed elsewhere. Refresh and try again.");
        await tx.execute(sql`insert into operator_console.actor_reviews (pickup_id, return_id, decision, note, created_at)
          values (${args.pickup}, ${args.returned}, ${args.decision}, ${args.note}, ${Date.now()})`);
        return { saved: true };
      });
    },
  }),
};
