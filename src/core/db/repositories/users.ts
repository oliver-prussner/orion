import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { auditLog, users } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Creates Orion's user row the first time an allow-listed person signs in, and
 * records it in the audit log. Server-only: callers must have checked the
 * allow-list and verified the Supabase session first. Safe to call on every sign-in.
 */
export async function provisionUser(db: Database, user: { id: string; email: string }): Promise<{ created: boolean }> {
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(users)
      .values({ id: user.id, email: user.email })
      .onConflictDoNothing({ target: users.id })
      .returning({ id: users.id });
    if (inserted.length === 0) return { created: false };
    await tx.insert(auditLog).values({
      userId: user.id,
      actor: "system",
      action: "create",
      entityType: "users",
      entityId: user.id,
      after: { email: user.email },
      context: "first sign-in",
    });
    return { created: true };
  });
}

export async function findUser(db: Database, id: string) {
  const [row] = await db.select().from(users).where(eq(users.id, id));
  return row ?? null;
}
