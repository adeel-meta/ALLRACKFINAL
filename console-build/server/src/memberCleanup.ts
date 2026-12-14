import { rmSync } from "node:fs";
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import type { BunSQLDatabase } from "drizzle-orm/bun-sql";
import * as schema from "./schema";
import { resolveConsoleDataDir } from "./dbMaintenance";

/** Drain a small persisted cleanup queue; failed filesystem operations stay retryable. */
export async function retryPortraitCleanup(db: BunSQLDatabase<typeof schema>, spaceDir: string): Promise<void> {
  const pending = await db.select().from(schema.portraitCleanup).limit(20);
  for (const { memberId } of pending) {
    try {
      const [member] = await db.select({ id: schema.members.id }).from(schema.members)
        .where(eq(schema.members.id, memberId)).limit(1);
      if (member) continue;
      rmSync(resolve(resolveConsoleDataDir(spaceDir), "member-photos", String(memberId)), { recursive: true, force: true });
      await db.delete(schema.portraitCleanup).where(eq(schema.portraitCleanup.memberId, memberId));
    } catch (error) {
      console.error(`Portrait cleanup remains pending for deleted member ${memberId}`, error);
    }
  }
}
