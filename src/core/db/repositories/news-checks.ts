import { and, eq, inArray, max } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { PlainDate } from "@/core/finance";
import * as schema from "../schema";
import { auditLog, newsChecks } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface NewsCheck {
  readonly id: string;
  readonly securityId: string;
  readonly note: string;
  readonly sourceUrl: string;
  readonly coversThrough: PlainDate;
  readonly proposer: string;
  readonly createdAt: Date;
}

const toCheck = (r: typeof newsChecks.$inferSelect): NewsCheck => ({
  id: r.id,
  securityId: r.securityId,
  note: r.note,
  sourceUrl: r.sourceUrl,
  coversThrough: r.coversThrough as PlainDate,
  proposer: r.proposer,
  createdAt: r.createdAt,
});

/**
 * "This news changes nothing" checks proposed through the Orion connector
 * (D-068). Only ollie's agreement clears a company from the re-research queue.
 * Every query filters by `userId`; every change is audited in the same transaction.
 */
export function newsChecksRepository(db: Database, userId: string) {
  return {
    /** Stores a proposal, replacing one still waiting for the same company. */
    async create(input: { securityId: string; note: string; sourceUrl: string; coversThrough: PlainDate }, proposer: string, at: Date = new Date()): Promise<{ check: NewsCheck; replaced: boolean }> {
      return db.transaction(async (tx) => {
        const replaced = await tx
          .update(newsChecks)
          .set({ status: "dismissed", decidedAt: at })
          .where(and(eq(newsChecks.userId, userId), eq(newsChecks.securityId, input.securityId), eq(newsChecks.status, "pending")))
          .returning({ id: newsChecks.id });
        for (const r of replaced)
          await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "news_checks", entityId: r.id, before: { status: "pending" }, after: { status: "dismissed", replacedByNewer: true } });
        const [row] = await tx.insert(newsChecks).values({ userId, ...input, note: input.note.trim(), proposer, createdAt: at }).returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "news_checks", entityId: row!.id, after: { securityId: input.securityId, coversThrough: input.coversThrough, proposer } });
        return { check: toCheck(row!), replaced: replaced.length > 0 };
      });
    },

    /** Proposals waiting for ollie, oldest first. */
    async pending(): Promise<NewsCheck[]> {
      const rows = await db
        .select()
        .from(newsChecks)
        .where(and(eq(newsChecks.userId, userId), eq(newsChecks.status, "pending")))
        .orderBy(newsChecks.createdAt);
      return rows.map(toCheck);
    },

    /** Per company, the date up to which ollie agreed that the news changes nothing. */
    async agreedThrough(securityIds: readonly string[]): Promise<Map<string, PlainDate>> {
      if (securityIds.length === 0) return new Map();
      const rows = await db
        .select({ securityId: newsChecks.securityId, through: max(newsChecks.coversThrough) })
        .from(newsChecks)
        .where(and(eq(newsChecks.userId, userId), eq(newsChecks.status, "agreed"), inArray(newsChecks.securityId, [...securityIds])))
        .groupBy(newsChecks.securityId);
      return new Map(rows.map((r) => [r.securityId, r.through as PlainDate]));
    },

    /** ollie agrees or dismisses; false when it was already decided. */
    async decide(id: string, decision: "agreed" | "dismissed", at: Date = new Date()): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(newsChecks)
          .set({ status: decision, decidedAt: at })
          .where(and(eq(newsChecks.userId, userId), eq(newsChecks.id, id), eq(newsChecks.status, "pending")))
          .returning({ id: newsChecks.id });
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "news_checks", entityId: id, before: { status: "pending" }, after: { status: decision } });
        return true;
      });
    },
  };
}

export type NewsChecksRepository = ReturnType<typeof newsChecksRepository>;
