import { and, asc, count, eq, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { auditLog, comparisonSetMembers, comparisonSets, exchanges, securities } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type ComparisonSetRow = typeof comparisonSets.$inferSelect;
export type ComparisonSetMemberRow = typeof comparisonSetMembers.$inferSelect;
type SecurityRow = typeof securities.$inferSelect;

export const MIN_COMPARISON_MEMBERS = 2;
export const MAX_COMPARISON_MEMBERS = 10;

export interface ComparisonSetSummary extends ComparisonSetRow {
  memberCount: number;
}

export interface ComparisonMemberView {
  member: ComparisonSetMemberRow;
  security: SecurityRow;
  exchangeCode: string;
}

export interface ComparisonSetView {
  set: ComparisonSetRow;
  /** In column order; the first is the reference company for period alignment. */
  members: ComparisonMemberView[];
}

export class ComparisonSetInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ComparisonSetInputError";
  }
}

function snapshot(row: object): Record<string, unknown> {
  return JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
}

function checkMembers(securityIds: readonly string[]): void {
  if (securityIds.length < MIN_COMPARISON_MEMBERS) throw new ComparisonSetInputError(`A comparison needs at least ${MIN_COMPARISON_MEMBERS} companies.`);
  if (securityIds.length > MAX_COMPARISON_MEMBERS) throw new ComparisonSetInputError(`A comparison can hold at most ${MAX_COMPARISON_MEMBERS} companies.`);
  if (new Set(securityIds).size !== securityIds.length) throw new ComparisonSetInputError("A company appears more than once.");
}

/**
 * Comparison sets for one user. Every query filters by `userId` (CLAUDE.md §4)
 * and every change writes an audit entry in the same database transaction.
 */
export function comparisonsRepository(db: Database, userId: string) {
  async function ownSet(tx: Database, id: string): Promise<ComparisonSetRow | null> {
    const [row] = await tx.select().from(comparisonSets).where(and(eq(comparisonSets.userId, userId), eq(comparisonSets.id, id)));
    return row ?? null;
  }

  async function insertMembers(tx: Database, setId: string, securityIds: readonly string[]) {
    const found = await tx.select({ id: securities.id }).from(securities).where(inArray(securities.id, [...securityIds]));
    if (found.length !== securityIds.length) throw new ComparisonSetInputError("One of the companies is not in the security master.");
    const rows = await tx
      .insert(comparisonSetMembers)
      .values(securityIds.map((securityId, position) => ({ userId, comparisonSetId: setId, securityId, position })))
      .returning();
    await tx.insert(auditLog).values(
      rows.map((r) => ({ userId, actor: "user" as const, action: "create" as const, entityType: "comparison_set_members", entityId: r.id, after: snapshot(r) })),
    );
  }

  return {
    /** Creates a set with its members in the given order. */
    async createSet(input: { name: string; purpose?: string | null; securityIds: readonly string[] }): Promise<ComparisonSetRow> {
      checkMembers(input.securityIds);
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(comparisonSets)
          .values({ userId, name: input.name, purpose: input.purpose ?? null })
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "comparison_sets", entityId: row!.id, after: snapshot(row!) });
        await insertMembers(tx, row!.id, input.securityIds);
        return row!;
      });
    },

    async listSets(): Promise<ComparisonSetSummary[]> {
      const rows = await db
        .select({ set: comparisonSets, memberCount: count(comparisonSetMembers.id) })
        .from(comparisonSets)
        .leftJoin(comparisonSetMembers, eq(comparisonSetMembers.comparisonSetId, comparisonSets.id))
        .where(eq(comparisonSets.userId, userId))
        .groupBy(comparisonSets.id)
        .orderBy(asc(comparisonSets.name));
      return rows.map((r) => ({ ...r.set, memberCount: Number(r.memberCount) }));
    },

    async getSet(id: string): Promise<ComparisonSetView | null> {
      const set = await ownSet(db, id);
      if (!set) return null;
      const members = await db
        .select({ member: comparisonSetMembers, security: securities, exchangeCode: exchanges.code })
        .from(comparisonSetMembers)
        .innerJoin(securities, eq(securities.id, comparisonSetMembers.securityId))
        .innerJoin(exchanges, eq(exchanges.id, securities.exchangeId))
        .where(and(eq(comparisonSetMembers.userId, userId), eq(comparisonSetMembers.comparisonSetId, id)))
        .orderBy(asc(comparisonSetMembers.position));
      return { set, members };
    },

    async updateSet(id: string, input: { name: string; purpose?: string | null }): Promise<ComparisonSetRow | null> {
      return db.transaction(async (tx) => {
        const before = await ownSet(tx, id);
        if (!before) return null;
        const [row] = await tx
          .update(comparisonSets)
          .set({ name: input.name, purpose: input.purpose ?? null })
          .where(and(eq(comparisonSets.userId, userId), eq(comparisonSets.id, id)))
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "comparison_sets", entityId: id, before: snapshot(before), after: snapshot(row!) });
        return row!;
      });
    },

    /** Replaces the members (and their order). Returns false when the set is not the user's. */
    async replaceMembers(id: string, securityIds: readonly string[]): Promise<boolean> {
      checkMembers(securityIds);
      return db.transaction(async (tx) => {
        if (!(await ownSet(tx, id))) return false;
        const removed = await tx
          .delete(comparisonSetMembers)
          .where(and(eq(comparisonSetMembers.userId, userId), eq(comparisonSetMembers.comparisonSetId, id)))
          .returning();
        if (removed.length > 0) {
          await tx.insert(auditLog).values(
            removed.map((r) => ({ userId, actor: "user" as const, action: "delete" as const, entityType: "comparison_set_members", entityId: r.id, before: snapshot(r), context: `members of comparison set ${id} replaced` })),
          );
        }
        await insertMembers(tx, id, securityIds);
        return true;
      });
    },

    /** Deletes a set and its members; the audit log keeps a copy of each. */
    async deleteSet(id: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const members = await tx
          .delete(comparisonSetMembers)
          .where(and(eq(comparisonSetMembers.userId, userId), eq(comparisonSetMembers.comparisonSetId, id)))
          .returning();
        const [row] = await tx
          .delete(comparisonSets)
          .where(and(eq(comparisonSets.userId, userId), eq(comparisonSets.id, id)))
          .returning();
        if (!row) return false;
        await tx.insert(auditLog).values([
          ...members.map((m) => ({ userId, actor: "user" as const, action: "delete" as const, entityType: "comparison_set_members", entityId: m.id, before: snapshot(m), context: `comparison set ${id} deleted` })),
          { userId, actor: "user" as const, action: "delete" as const, entityType: "comparison_sets", entityId: id, before: snapshot(row) },
        ]);
        return true;
      });
    },
  };
}

export type ComparisonsRepository = ReturnType<typeof comparisonsRepository>;
