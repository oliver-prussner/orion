import { and, desc, eq, gte } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { auditLog, statementDrafts } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export type StatementDraftRow = typeof statementDrafts.$inferSelect;

export interface NewStatementDraft {
  exchange: string;
  code: string;
  companyName: string;
  periods: string[];
  body: string;
  source: string;
}

/**
 * Statements files waiting for ollie's confirmation (T14, D-035). The connector
 * creates drafts; only ollie, on /research/statements, imports or discards
 * them. Every change is audited with where the draft came from.
 */
export function statementDraftsRepository(db: Database, userId: string) {
  const decide = async (id: string, status: "imported" | "discarded", at: Date, withdrawn?: string) =>
    db.transaction(async (tx) => {
      const [row] = await tx
        .update(statementDrafts)
        .set({ status, decidedAt: at })
        .where(and(eq(statementDrafts.userId, userId), eq(statementDrafts.id, id), eq(statementDrafts.status, "pending")))
        .returning();
      if (!row) return false;
      await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "statement_drafts", entityId: id, before: { status: "pending" }, after: { status, ...(withdrawn ? { withdrawnByProposer: withdrawn } : {}) } });
      return true;
    });

  return {
    /** Stores the file in place of one still waiting for the same company and the same years. */
    async create(input: NewStatementDraft): Promise<StatementDraftRow> {
      return db.transaction(async (tx) => {
        const years = (p: readonly string[]) => [...p].sort().join();
        const waiting = await tx
          .select({ id: statementDrafts.id, periods: statementDrafts.periods })
          .from(statementDrafts)
          .where(and(eq(statementDrafts.userId, userId), eq(statementDrafts.exchange, input.exchange), eq(statementDrafts.code, input.code), eq(statementDrafts.status, "pending")));
        for (const old of waiting.filter((d) => years(d.periods) === years(input.periods))) {
          await tx.update(statementDrafts).set({ status: "discarded", decidedAt: new Date() }).where(and(eq(statementDrafts.userId, userId), eq(statementDrafts.id, old.id)));
          await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "statement_drafts", entityId: old.id, before: { status: "pending" }, after: { status: "discarded", replacedByNewer: true } });
        }
        const [row] = await tx.insert(statementDrafts).values({ ...input, userId }).returning();
        await tx.insert(auditLog).values({
          userId,
          actor: "user",
          action: "create",
          entityType: "statement_drafts",
          entityId: row!.id,
          after: { company: `${input.exchange}:${input.code}`, periods: input.periods, source: input.source },
        });
        return row!;
      });
    },

    /** Drafts waiting for a decision, newest first. */
    async pending(): Promise<StatementDraftRow[]> {
      return db
        .select()
        .from(statementDrafts)
        .where(and(eq(statementDrafts.userId, userId), eq(statementDrafts.status, "pending")))
        .orderBy(desc(statementDrafts.createdAt));
    },

    /** Drafts imported on or after `since`, latest first, so the page can say what an import did. */
    async importedSince(since: Date): Promise<StatementDraftRow[]> {
      return db
        .select()
        .from(statementDrafts)
        .where(and(eq(statementDrafts.userId, userId), eq(statementDrafts.status, "imported"), gte(statementDrafts.decidedAt, since)))
        .orderBy(desc(statementDrafts.decidedAt));
    },

    async get(id: string): Promise<StatementDraftRow | null> {
      const [row] = await db.select().from(statementDrafts).where(and(eq(statementDrafts.userId, userId), eq(statementDrafts.id, id)));
      return row ?? null;
    },

    /** Marks a pending draft imported (after its statements were stored). False when it was not pending. */
    markImported: (id: string, at: Date = new Date()) => decide(id, "imported", at),
    /** `withdrawn`: the proposer's reason, when Claude takes its own draft back instead of ollie discarding it. */
    discard: (id: string, at: Date = new Date(), withdrawn?: string) => decide(id, "discarded", at, withdrawn),
  };
}

export type StatementDraftsRepository = ReturnType<typeof statementDraftsRepository>;
