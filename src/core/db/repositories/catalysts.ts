import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { plainDate, type PlainDate } from "@/core/finance";
import * as schema from "../schema";
import { auditLog, catalystEvents, exchanges, securities } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export const CATALYST_KINDS = ["results", "agm", "ex_dividend", "dividend_payment", "investor_day", "other"] as const;
export type CatalystKind = (typeof CATALYST_KINDS)[number];

export interface CatalystInput {
  readonly securityId: string;
  readonly kind: CatalystKind;
  readonly eventDate: PlainDate;
  readonly confirmed: boolean;
  readonly title: string;
  readonly sourceDescription: string;
  readonly sourceUrl?: string | null;
}

export interface CatalystEvent extends CatalystInput {
  readonly id: string;
  readonly sourceUrl: string | null;
  readonly ticker: string;
  readonly securityName: string;
  readonly exchangeCode: string;
}

export class CatalystError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalystError";
  }
}

function clean(input: CatalystInput) {
  const title = input.title.trim();
  const sourceDescription = input.sourceDescription.trim();
  const sourceUrl = input.sourceUrl?.trim() || null;
  if (!title) throw new CatalystError("Give the event a title.");
  if (!sourceDescription) throw new CatalystError("Say where the date comes from.");
  if (sourceUrl && !sourceUrl.startsWith("https://")) throw new CatalystError("The link must start with https://.");
  return { securityId: input.securityId, kind: input.kind, eventDate: input.eventDate, confirmed: input.confirmed, title, sourceDescription, sourceUrl };
}

const snapshot = (r: typeof catalystEvents.$inferSelect) => ({
  securityId: r.securityId,
  kind: r.kind,
  eventDate: r.eventDate,
  confirmed: r.confirmed,
  title: r.title,
  sourceDescription: r.sourceDescription,
  sourceUrl: r.sourceUrl,
});

/** Catalyst calendar (roadmap D3, issue #115): dated events with their source; every change audited. */
export function catalystsRepository(db: Database, userId: string) {
  const select = () =>
    db
      .select({ event: catalystEvents, ticker: securities.ticker, name: securities.name, exchangeCode: exchanges.code })
      .from(catalystEvents)
      .innerJoin(securities, eq(catalystEvents.securityId, securities.id))
      .innerJoin(exchanges, eq(securities.exchangeId, exchanges.id));
  type Row = Awaited<ReturnType<ReturnType<typeof select>["where"]>>[number];
  const toEvent = (r: Row): CatalystEvent => ({
    id: r.event.id,
    securityId: r.event.securityId,
    kind: r.event.kind,
    eventDate: plainDate(r.event.eventDate),
    confirmed: r.event.confirmed,
    title: r.event.title,
    sourceDescription: r.event.sourceDescription,
    sourceUrl: r.event.sourceUrl,
    ticker: r.ticker,
    securityName: r.name,
    exchangeCode: r.exchangeCode,
  });

  return {
    async add(input: CatalystInput): Promise<CatalystEvent> {
      const values = clean(input);
      const id = await db.transaction(async (tx) => {
        const [row] = await tx.insert(catalystEvents).values({ ...values, userId }).returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "catalyst_events", entityId: row!.id, after: snapshot(row!) });
        return row!.id;
      });
      return (await this.get(id))!;
    },

    async update(id: string, input: CatalystInput): Promise<CatalystEvent | null> {
      const values = clean(input);
      const done = await db.transaction(async (tx) => {
        const [before] = await tx.select().from(catalystEvents).where(and(eq(catalystEvents.userId, userId), eq(catalystEvents.id, id)));
        if (!before) return false;
        const [row] = await tx.update(catalystEvents).set(values).where(and(eq(catalystEvents.userId, userId), eq(catalystEvents.id, id))).returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "catalyst_events", entityId: id, before: snapshot(before), after: snapshot(row!) });
        return true;
      });
      return done ? this.get(id) : null;
    },

    async delete(id: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx.delete(catalystEvents).where(and(eq(catalystEvents.userId, userId), eq(catalystEvents.id, id))).returning();
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "catalyst_events", entityId: id, before: snapshot(row) });
        return true;
      });
    },

    async get(id: string): Promise<CatalystEvent | null> {
      const [row] = await select().where(and(eq(catalystEvents.userId, userId), eq(catalystEvents.id, id)));
      return row ? toEvent(row) : null;
    },

    /** Events from `from` to `to` (inclusive), soonest first; optionally only for some securities. */
    async between(from: PlainDate, to: PlainDate, securityIds?: readonly string[]): Promise<CatalystEvent[]> {
      if (securityIds && securityIds.length === 0) return [];
      const conditions = [eq(catalystEvents.userId, userId), gte(catalystEvents.eventDate, from), lte(catalystEvents.eventDate, to)];
      if (securityIds) conditions.push(inArray(catalystEvents.securityId, [...securityIds]));
      const rows = await select()
        .where(and(...conditions))
        .orderBy(asc(catalystEvents.eventDate), asc(securities.ticker));
      return rows.map(toEvent);
    },
  };
}

export type CatalystsRepository = ReturnType<typeof catalystsRepository>;
