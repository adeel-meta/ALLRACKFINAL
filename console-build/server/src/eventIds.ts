import { sql } from "drizzle-orm";
import type { BunSQLDatabase } from "drizzle-orm/bun-sql";
import type * as schema from "./schema";

/** Allocate IDs without reading or locking the growing event ledger. */
export async function allocateEventIds(db: Pick<BunSQLDatabase<typeof schema>, "execute">, count: number): Promise<string[]> {
  if (!Number.isSafeInteger(count) || count < 0 || count > 432_000) throw new Error("Invalid event allocation size.");
  if (count === 0) return [];
  const rows = await db.execute<{ id: string }>(sql`
    select 'EV-' || nextval('operator_console.event_id_seq')::text as id
    from generate_series(1, ${count})
  `);
  return rows.map(row => row.id);
}
