import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { credibility, plainDate, type Credibility, type PlainDate, type PromiseOutcome } from "@/core/finance";
import * as schema from "../schema";
import { auditLog, managementPromises } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
type Row = typeof managementPromises.$inferSelect;

export type PromiseKind = Row["kind"];

export interface PromiseInput {
  securityId: string;
  kind: PromiseKind;
  statement: string;
  madeOn: PlainDate;
  dueBy: PlainDate;
  sourceDescription: string;
  sourceUrl?: string | null;
  eventId?: string | null;
}

export interface PromiseResolution {
  outcome: PromiseOutcome;
  resolvedOn: PlainDate;
  resolutionSource: string;
  resolutionNote?: string | null;
}

export interface ManagementPromise {
  id: string;
  securityId: string;
  kind: PromiseKind;
  statement: string;
  madeOn: PlainDate;
  dueBy: PlainDate;
  sourceDescription: string;
  sourceUrl: string | null;
  eventId: string | null;
  outcome: PromiseOutcome | null;
  resolvedOn: PlainDate | null;
  resolutionSource: string | null;
  resolutionNote: string | null;
}

export class PromiseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PromiseError";
  }
}

const toPromise = (r: Row): ManagementPromise => ({
  id: r.id,
  securityId: r.securityId,
  kind: r.kind,
  statement: r.statement,
  madeOn: plainDate(r.madeOn),
  dueBy: plainDate(r.dueBy),
  sourceDescription: r.sourceDescription,
  sourceUrl: r.sourceUrl,
  eventId: r.eventId,
  outcome: r.outcome,
  resolvedOn: r.resolvedOn ? plainDate(r.resolvedOn) : null,
  resolutionSource: r.resolutionSource,
  resolutionNote: r.resolutionNote,
});

function snapshot(row: object): Record<string, unknown> {
  return JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
}

/**
 * Management credibility ledger (issue #254): promises by company and their
 * outcomes. An outcome is recorded once; after that the promise cannot change
 * (database trigger). An unresolved promise entered by mistake can be deleted.
 * Every change is audited.
 */
export function credibilityRepository(db: Database, userId: string) {
  return {
    async add(input: PromiseInput): Promise<ManagementPromise> {
      const statement = input.statement.trim();
      const sourceDescription = input.sourceDescription.trim();
      if (!statement) throw new PromiseError("Write what management promised.");
      if (!sourceDescription) throw new PromiseError("Say where it was said.");
      if (input.dueBy < input.madeOn) throw new PromiseError("The due date cannot be before the date it was said.");
      if (input.sourceUrl && !input.sourceUrl.startsWith("https://")) throw new PromiseError("Links must start with https://.");
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(managementPromises)
          .values({ userId, securityId: input.securityId, kind: input.kind, statement, madeOn: input.madeOn, dueBy: input.dueBy, sourceDescription, sourceUrl: input.sourceUrl || null, eventId: input.eventId ?? null })
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "management_promises", entityId: row!.id, after: snapshot(row!) });
        return toPromise(row!);
      });
    },

    /** Records what happened. Returns null when the promise is not the user's or already resolved. */
    async resolve(id: string, r: PromiseResolution): Promise<ManagementPromise | null> {
      const resolutionSource = r.resolutionSource.trim();
      if (!resolutionSource) throw new PromiseError("Say where the outcome is shown.");
      return db.transaction(async (tx) => {
        const [before] = await tx.select().from(managementPromises).where(and(eq(managementPromises.userId, userId), eq(managementPromises.id, id), isNull(managementPromises.outcome)));
        if (!before) return null;
        if (r.resolvedOn < before.madeOn) throw new PromiseError("The outcome date cannot be before the promise was made.");
        const [row] = await tx
          .update(managementPromises)
          .set({ outcome: r.outcome, resolvedOn: r.resolvedOn, resolutionSource, resolutionNote: r.resolutionNote?.trim() || null })
          .where(eq(managementPromises.id, id))
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "management_promises", entityId: id, before: snapshot(before), after: snapshot(row!) });
        return toPromise(row!);
      });
    },

    /** Deletes an unresolved promise entered by mistake. */
    async deletePending(id: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx.delete(managementPromises).where(and(eq(managementPromises.userId, userId), eq(managementPromises.id, id), isNull(managementPromises.outcome))).returning();
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "management_promises", entityId: id, before: snapshot(row) });
        return true;
      });
    },

    /** A company's promises, by due date. */
    async forSecurity(securityId: string): Promise<ManagementPromise[]> {
      const rows = await db
        .select()
        .from(managementPromises)
        .where(and(eq(managementPromises.userId, userId), eq(managementPromises.securityId, securityId)))
        .orderBy(asc(managementPromises.dueBy), asc(managementPromises.createdAt));
      return rows.map(toPromise);
    },

    /** Credibility per security, for the given securities (those with promises). */
    async scores(securityIds: readonly string[], today: PlainDate): Promise<Map<string, Credibility>> {
      if (securityIds.length === 0) return new Map();
      const rows = await db
        .select()
        .from(managementPromises)
        .where(and(eq(managementPromises.userId, userId), inArray(managementPromises.securityId, [...securityIds])));
      const by = new Map<string, ManagementPromise[]>();
      for (const r of rows.map(toPromise)) by.set(r.securityId, [...(by.get(r.securityId) ?? []), r]);
      return new Map([...by].map(([id, list]) => [id, credibility(list, today)]));
    },
  };
}

export type CredibilityRepository = ReturnType<typeof credibilityRepository>;
