import { and, eq, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { auditLog, pushSubscriptions } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;

export interface NewPushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
  label: string;
  minMateriality: PushSubscriptionRow["minMateriality"];
}

/** Audit copy without the browser's keys (they are credentials for that device). */
function safe(row: PushSubscriptionRow) {
  return { id: row.id, label: row.label, minMateriality: row.minMateriality, endpointHost: new URL(row.endpoint).host };
}

/**
 * Devices that receive alert notifications, for one user. Every query filters
 * by `userId`; changes are audited without the device keys.
 */
export function pushSubscriptionsRepository(db: Database, userId: string) {
  return {
    /** Saves a device; subscribing the same browser again updates its keys and settings. */
    async save(input: NewPushSubscription): Promise<PushSubscriptionRow> {
      return db.transaction(async (tx) => {
        const rows = await tx
          .insert(pushSubscriptions)
          .values({ ...input, userId })
          .onConflictDoUpdate({
            target: pushSubscriptions.endpoint,
            set: { p256dh: input.p256dh, auth: input.auth, label: input.label, minMateriality: input.minMateriality, failureCount: 0 },
            // Never take over another user's device row.
            setWhere: sql`${pushSubscriptions.userId} = ${userId}`,
          })
          .returning();
        const row = rows[0];
        if (!row) throw new Error("This browser is registered to another user");
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "push_subscriptions", entityId: row.id, after: safe(row) });
        return row;
      });
    },

    async list(): Promise<PushSubscriptionRow[]> {
      return db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId)).orderBy(pushSubscriptions.createdAt);
    },

    async remove(id: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.id, id))).returning();
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "push_subscriptions", entityId: id, before: safe(row) });
        return true;
      });
    },

    async recordSuccess(id: string, at: Date = new Date()): Promise<void> {
      await db.update(pushSubscriptions).set({ lastSuccessAt: at, failureCount: 0 }).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.id, id)));
    },

    async recordFailure(id: string): Promise<void> {
      await db
        .update(pushSubscriptions)
        .set({ failureCount: sql`${pushSubscriptions.failureCount} + 1` })
        .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.id, id)));
    },

    /** Removes a device the push service says no longer exists (HTTP 404 or 410). */
    async removeExpired(id: string): Promise<void> {
      await db.transaction(async (tx) => {
        const [row] = await tx.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.id, id))).returning();
        if (row) await tx.insert(auditLog).values({ userId, actor: "system", action: "delete", entityType: "push_subscriptions", entityId: id, before: safe(row), context: "push service reported the subscription expired" });
      });
    },
  };
}

export type PushSubscriptionsRepository = ReturnType<typeof pushSubscriptionsRepository>;
