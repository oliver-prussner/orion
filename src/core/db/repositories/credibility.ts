import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { credibility, plainDate, toDecimal, type Credibility, type Decimal, type GuidedNumber, type PlainDate, type PromiseOutcome } from "@/core/finance";
import * as schema from "../schema";
import { auditLog, managementPromises, securities } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
type Row = typeof managementPromises.$inferSelect;

export type PromiseKind = Row["kind"];

/** Who recorded it: ollie on the company page, or Claude with a quote Orion found on the page (D-192). */
export type PromiseRecorder = Row["recordedBy"];

export interface PromiseTarget extends GuidedNumber {
  unit: string;
}

export interface PromiseInput {
  securityId: string;
  kind: PromiseKind;
  statement: string;
  madeOn: PlainDate;
  dueBy: PlainDate;
  sourceDescription: string;
  sourceUrl?: string | null;
  eventId?: string | null;
  target?: PromiseTarget | null;
}

export interface PromiseResolution {
  outcome: PromiseOutcome;
  resolvedOn: PlainDate;
  resolutionSource: string;
  resolutionNote?: string | null;
  actual?: Decimal | null;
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
  target: PromiseTarget | null;
  actual: Decimal | null;
  recordedBy: PromiseRecorder;
  outcomeBy: PromiseRecorder | null;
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
  target: r.targetBetter && r.targetUnit ? { low: r.targetLow === null ? null : toDecimal(r.targetLow), high: r.targetHigh === null ? null : toDecimal(r.targetHigh), unit: r.targetUnit, better: r.targetBetter } : null,
  actual: r.actual === null ? null : toDecimal(r.actual),
  recordedBy: r.recordedBy,
  outcomeBy: r.outcomeBy,
});

const actorOf = (by: PromiseRecorder) => (by === "claude" ? ("system" as const) : ("user" as const));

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
    async add(input: PromiseInput, by: PromiseRecorder = "user"): Promise<ManagementPromise> {
      const statement = input.statement.trim();
      const sourceDescription = input.sourceDescription.trim();
      if (!statement) throw new PromiseError("Write what management promised.");
      if (!sourceDescription) throw new PromiseError("Say where it was said.");
      if (input.dueBy < input.madeOn) throw new PromiseError("The due date cannot be before the date it was said.");
      if (input.sourceUrl && !input.sourceUrl.startsWith("https://")) throw new PromiseError("Links must start with https://.");
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(managementPromises)
          .values({ userId, securityId: input.securityId, kind: input.kind, statement, madeOn: input.madeOn, dueBy: input.dueBy, sourceDescription, sourceUrl: input.sourceUrl || null, eventId: input.eventId ?? null, targetLow: input.target?.low?.toString() ?? null, targetHigh: input.target?.high?.toString() ?? null, targetUnit: input.target?.unit ?? null, targetBetter: input.target?.better ?? null, recordedBy: by })
          .returning();
        await tx.insert(auditLog).values({ userId, actor: actorOf(by), action: "create", entityType: "management_promises", entityId: row!.id, after: snapshot(row!) });
        return toPromise(row!);
      });
    },

    /** Records what happened. Returns null when the promise is not the user's or already resolved. */
    async resolve(id: string, r: PromiseResolution, by: PromiseRecorder = "user"): Promise<ManagementPromise | null> {
      const resolutionSource = r.resolutionSource.trim();
      if (!resolutionSource) throw new PromiseError("Say where the outcome is shown.");
      return db.transaction(async (tx) => {
        const [before] = await tx.select().from(managementPromises).where(and(eq(managementPromises.userId, userId), eq(managementPromises.id, id), isNull(managementPromises.outcome)));
        if (!before) return null;
        if (r.resolvedOn < before.madeOn) throw new PromiseError("The outcome date cannot be before the promise was made.");
        const [row] = await tx
          .update(managementPromises)
          .set({ outcome: r.outcome, resolvedOn: r.resolvedOn, resolutionSource, resolutionNote: r.resolutionNote?.trim() || null, actual: r.actual?.toString() ?? null, outcomeBy: by })
          .where(eq(managementPromises.id, id))
          .returning();
        await tx.insert(auditLog).values({ userId, actor: actorOf(by), action: "update", entityType: "management_promises", entityId: id, before: snapshot(before), after: snapshot(row!) });
        return toPromise(row!);
      });
    },

    /** Takes back an outcome Claude recorded (D-192), so the promise is open again. One ollie recorded stays. */
    async undoClaudeOutcome(id: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const mine = and(eq(managementPromises.userId, userId), eq(managementPromises.id, id), isNotNull(managementPromises.outcome), eq(managementPromises.outcomeBy, "claude"));
        const [before] = await tx.select().from(managementPromises).where(mine);
        if (!before) return false;
        const [row] = await tx.update(managementPromises).set({ outcome: null, resolvedOn: null, resolutionSource: null, resolutionNote: null, actual: null, outcomeBy: null }).where(mine).returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "management_promises", entityId: id, before: snapshot(before), after: snapshot(row!) });
        return true;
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

    /** Every promise, by due date. */
    async all(): Promise<ManagementPromise[]> {
      const rows = await db.select().from(managementPromises).where(eq(managementPromises.userId, userId)).orderBy(asc(managementPromises.dueBy), asc(managementPromises.createdAt));
      return rows.map(toPromise);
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

    /** Every forecast or promise with a known result, under the company's name: the company is the source that made it. */
    async settled(): Promise<{ publisher: string; outcome: PromiseOutcome }[]> {
      const rows = await db
        .select({ publisher: securities.name, outcome: managementPromises.outcome })
        .from(managementPromises)
        .innerJoin(securities, eq(securities.id, managementPromises.securityId))
        .where(and(eq(managementPromises.userId, userId), isNotNull(managementPromises.outcome)));
      return rows.map((r) => ({ publisher: r.publisher, outcome: r.outcome! }));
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
