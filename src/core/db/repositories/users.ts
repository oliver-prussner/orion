import { asc, eq } from "drizzle-orm";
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

export type UserRow = typeof users.$inferSelect;

/** Preferences a user can change in Settings. Validated by the caller. */
export interface UserPreferences {
  displayName: string | null;
  reportingCurrency: string;
  timeZone: string;
}

const PREFERENCE_KEYS = ["displayName", "reportingCurrency", "timeZone"] as const satisfies readonly (keyof UserPreferences)[];

/**
 * The signed-in user's own row. Every query filters by `userId` (CLAUDE.md §4);
 * a change writes an audit entry, holding only the fields that changed, in the
 * same database transaction.
 */
export function usersRepository(db: Database, userId: string) {
  return {
    async get(): Promise<UserRow | null> {
      return findUser(db, userId);
    },

    /** Saves preferences. Returns the row and the names of the fields that changed (none: nothing written). */
    async updatePreferences(input: UserPreferences): Promise<{ user: UserRow; changed: (keyof UserPreferences)[] }> {
      return db.transaction(async (tx) => {
        const [current] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
        if (!current) throw new Error(`User ${userId} not found`);
        const changed = PREFERENCE_KEYS.filter((k) => current[k] !== input[k]);
        if (changed.length === 0) return { user: current, changed };
        const [user] = await tx
          .update(users)
          .set(Object.fromEntries(changed.map((k) => [k, input[k]])))
          .where(eq(users.id, userId))
          .returning();
        await tx.insert(auditLog).values({
          userId,
          actor: "user",
          action: "update",
          entityType: "users",
          entityId: userId,
          before: Object.fromEntries(changed.map((k) => [k, current[k]])),
          after: Object.fromEntries(changed.map((k) => [k, input[k]])),
          context: "settings: preferences",
        });
        return { user: user!, changed };
      });
    },

    /** Saves the dashboard layout (issue #105); null restores the default. The caller validates it. */
    async saveDashboardLayout(layout: { id: string; visible: boolean }[] | null): Promise<void> {
      await db.transaction(async (tx) => {
        const [current] = await tx.select({ layout: users.dashboardLayout }).from(users).where(eq(users.id, userId)).for("update");
        if (!current) throw new Error(`User ${userId} not found`);
        await tx.update(users).set({ dashboardLayout: layout }).where(eq(users.id, userId));
        await tx.insert(auditLog).values({
          userId,
          actor: "user",
          action: "update",
          entityType: "users",
          entityId: userId,
          before: { dashboardLayout: current.layout },
          after: { dashboardLayout: layout },
          context: "dashboard: layout",
        });
      });
    },
  };
}

export type UsersRepository = ReturnType<typeof usersRepository>;

/** Every user's id, for jobs that work for each user (discovery, issue #203). */
export async function allUserIds(db: Database): Promise<string[]> {
  const rows = await db.select({ id: users.id }).from(users);
  return rows.map((r) => r.id);
}

/**
 * The licence holder (D-053): the first account created, which is the
 * person whose own API keys Orion uses for personal-use sources such as
 * FinancialFilings. Data from those sources is shown only to them and their
 * credits are spent only on companies they follow. Null before anyone signs in.
 */
export async function licenceHolderId(db: Database): Promise<string | null> {
  const [row] = await db.select({ id: users.id }).from(users).orderBy(asc(users.createdAt), asc(users.id)).limit(1);
  return row?.id ?? null;
}
