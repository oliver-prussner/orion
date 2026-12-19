import { and, desc, eq, inArray, max } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { PillarsSchema, type ThesisPillar } from "@/core/theses/structure";
import { auditLog, investmentDecisions, researchNotes, theses } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type ThesisRow = typeof theses.$inferSelect;
export type NoteRow = typeof researchNotes.$inferSelect;
export type DecisionRow = typeof investmentDecisions.$inferSelect;
export type DecisionAction = DecisionRow["action"];

export interface NewThesis {
  securityId: string;
  statement: string;
  wouldChangeMyMind: string;
  researchVersionId?: string | null;
  /** Pillars, indicators and kill criteria (issue #191). */
  pillars?: ThesisPillar[];
  sellConditions?: string | null;
  /** 1 (low) to 5 (high), when ollie gives it. */
  conviction?: number | null;
}

export interface NewDecision {
  securityId: string;
  action: DecisionAction;
  decidedOn: string;
  reasons: string;
  researchVersionId?: string | null;
  thesisId?: string | null;
  /** What Orion showed that changed or stopped this decision (proof gate, D-033). */
  changedByOrion?: string | null;
  /** Why a buy was recorded although the buy checks failed (issue #252). */
  gateOverrideReason?: string | null;
}

/** JSON-safe copy of a row for the audit log. */
function snapshot(row: object): Record<string, unknown> {
  return JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
}

/**
 * Theses, notes and investment decisions for one user (issue #43). Every query
 * filters by `userId`; every change is audited in the same database transaction.
 * Theses and decisions are append-only (database triggers refuse changes).
 */
export function journalRepository(db: Database, userId: string) {
  return {
    /** Adds a new thesis version; the latest version is the current thesis. */
    async addThesis(input: NewThesis): Promise<ThesisRow> {
      return db.transaction(async (tx) => {
        const [last] = await tx
          .select({ n: max(theses.versionNumber) })
          .from(theses)
          .where(and(eq(theses.userId, userId), eq(theses.securityId, input.securityId)));
        const [row] = await tx
          .insert(theses)
          .values({ ...input, pillars: PillarsSchema.parse(input.pillars ?? []), userId, versionNumber: (last?.n ?? 0) + 1 })
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "theses", entityId: row!.id, after: snapshot(row!) });
        return row!;
      });
    },

    /** Every thesis version for a security, newest first. */
    async thesisHistory(securityId: string): Promise<ThesisRow[]> {
      return db
        .select()
        .from(theses)
        .where(and(eq(theses.userId, userId), eq(theses.securityId, securityId)))
        .orderBy(desc(theses.versionNumber));
    },

    /** The current thesis per security id (every security when no ids are given), for holdings, watchlists and the dashboard. */
    async currentTheses(securityIds?: readonly string[]): Promise<Map<string, ThesisRow>> {
      if (securityIds?.length === 0) return new Map();
      const rows = await db
        .select()
        .from(theses)
        .where(and(eq(theses.userId, userId), securityIds ? inArray(theses.securityId, [...securityIds]) : undefined))
        .orderBy(desc(theses.versionNumber));
      const result = new Map<string, ThesisRow>();
      for (const row of rows) if (!result.has(row.securityId)) result.set(row.securityId, row);
      return result;
    },

    async addNote(input: { securityId: string; body: string; researchVersionId?: string | null }): Promise<NoteRow> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(researchNotes)
          .values({ ...input, userId })
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "research_notes", entityId: row!.id, after: snapshot(row!) });
        return row!;
      });
    },

    async notes(securityId: string): Promise<NoteRow[]> {
      return db
        .select()
        .from(researchNotes)
        .where(and(eq(researchNotes.userId, userId), eq(researchNotes.securityId, securityId)))
        .orderBy(desc(researchNotes.createdAt));
    },

    /** Deletes a working note; the audit entry keeps a copy. */
    async deleteNote(id: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .delete(researchNotes)
          .where(and(eq(researchNotes.userId, userId), eq(researchNotes.id, id)))
          .returning();
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "research_notes", entityId: id, before: snapshot(row) });
        return true;
      });
    },

    async recordDecision(input: NewDecision): Promise<DecisionRow> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(investmentDecisions)
          .values({ ...input, userId })
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "investment_decisions", entityId: row!.id, after: snapshot(row!) });
        return row!;
      });
    },

    /** Securities with a thesis or a decision (bias review, #197). */
    async securitiesWithRecords(): Promise<string[]> {
      const [t, d] = await Promise.all([
        db.selectDistinct({ id: theses.securityId }).from(theses).where(eq(theses.userId, userId)),
        db.selectDistinct({ id: investmentDecisions.securityId }).from(investmentDecisions).where(eq(investmentDecisions.userId, userId)),
      ]);
      return [...new Set([...t, ...d].map((r) => r.id))];
    },

    /** Decisions on a security, newest first. */
    async decisions(securityId: string): Promise<DecisionRow[]> {
      return db
        .select()
        .from(investmentDecisions)
        .where(and(eq(investmentDecisions.userId, userId), eq(investmentDecisions.securityId, securityId)))
        .orderBy(desc(investmentDecisions.decidedOn), desc(investmentDecisions.createdAt));
    },

    /** Every decision on every security, newest first (decision scoring, #196). */
    async allDecisions(): Promise<DecisionRow[]> {
      return db
        .select()
        .from(investmentDecisions)
        .where(eq(investmentDecisions.userId, userId))
        .orderBy(desc(investmentDecisions.decidedOn), desc(investmentDecisions.createdAt));
    },
  };
}

export type JournalRepository = ReturnType<typeof journalRepository>;
