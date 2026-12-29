import { and, eq, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { auditLog, setAsideDrafts } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** Postgres: the table does not exist. */
const UNDEFINED_TABLE = "42P01";

/**
 * Drafts ollie dismissed on "Waiting for you" (D-143): the screen stops asking
 * about them, and nothing is deleted. Every query filters by `userId`; every
 * change is audited in the same transaction.
 */
export function setAsideDraftsRepository(db: Database, userId: string) {
  return {
    /**
     * Draft id to the company it is about. Null while this database has no such table:
     * a screen can go live before migration 0076 is run on it, and must open without Dismiss.
     */
    async all(): Promise<Map<string, string> | null> {
      try {
        const rows = await db.select({ id: setAsideDrafts.draftId, securityId: setAsideDrafts.securityId }).from(setAsideDrafts).where(eq(setAsideDrafts.userId, userId));
        return new Map(rows.map((r) => [r.id, r.securityId]));
      } catch (error) {
        if (error instanceof Error && [error, error.cause].some((e) => (e as { code?: unknown } | undefined)?.code === UNDEFINED_TABLE)) return null;
        throw error;
      }
    },

    /** Stops asking about these drafts of one company. Ones already set aside stay so. */
    async setAside(securityId: string, draftIds: readonly string[], at: Date = new Date()): Promise<void> {
      if (draftIds.length === 0) return;
      await db.transaction(async (tx) => {
        const added = await tx
          .insert(setAsideDrafts)
          .values([...new Set(draftIds)].map((draftId) => ({ userId, draftId, securityId, setAsideAt: at })))
          .onConflictDoNothing()
          .returning({ id: setAsideDrafts.draftId });
        if (added.length > 0) await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "set_aside_drafts", entityId: securityId, after: { drafts: added.map((r) => r.id) } });
      });
    },

    /** Asks about them again. */
    async bringBack(securityId: string, draftIds: readonly string[]): Promise<void> {
      if (draftIds.length === 0) return;
      await db.transaction(async (tx) => {
        const removed = await tx
          .delete(setAsideDrafts)
          .where(and(eq(setAsideDrafts.userId, userId), eq(setAsideDrafts.securityId, securityId), inArray(setAsideDrafts.draftId, [...draftIds])))
          .returning({ id: setAsideDrafts.draftId });
        if (removed.length > 0) await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "set_aside_drafts", entityId: securityId, before: { drafts: removed.map((r) => r.id) } });
      });
    },
  };
}
