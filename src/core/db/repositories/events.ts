import { and, desc, eq, gte, inArray, isNull, lte, notInArray, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { plainDate, type Materiality, type PlainDate } from "@/core/finance";
import { readMateriality } from "@/core/events/routine";
import type * as schema from "../schema";
import { auditLog, entities, eventLinks, events, exchanges, securities } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Public-source providers whose terms allow personal use only (D-042, D-053):
 * their rows are shown only to the licence holder, the first account created.
 */
export const PERSONAL_LICENCE_EVENT_SOURCES: readonly string[] = ["financial-filings", "asx-notices", "asx-cash-flow"];

export const EVENT_KINDS = ["announcement", "filing", "insider_trade", "short_position", "macro_release", "shared_link", "public_record"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export const EVENT_CATEGORIES = ["results", "periodic_report", "dividend", "capital", "takeover", "guidance", "governance", "ownership", "other"] as const;
export type EventCategory = (typeof EVENT_CATEGORIES)[number];
export const MANUAL_SOURCE = "manual";

/** Plain names of public event sources, for alerts and screens (ASIC asks for credit when its data is shown). */
const SOURCE_NAMES: Record<string, string> = {
  "sec-edgar": "SEC EDGAR",
  "asic-short-selling": "ASIC short position reports",
  "financial-filings": "ASX, via FinancialFilings",
  "rba-cash-rate": "Reserve Bank of Australia",
  "asx-notices": "ASX, via FinancialFilings, read by Orion",
  "asx-cash-flow": "ASX, via FinancialFilings, read by Orion",
  "sec-wording": "SEC EDGAR, compared by Orion:",
  "sec-mentions": "SEC EDGAR",
  austender: "AusTender, Commonwealth of Australia (CC BY 3.0 AU)",
  usaspending: "USAspending.gov",
};

/** Where a provider event came from, e.g. "SEC EDGAR 8-K". */
export function eventSourceName(source: string, details: Record<string, unknown>): string {
  const form = typeof details.form === "string" ? `${/^\d(\/A)?$/.test(details.form) ? ", form" : ""} ${details.form}` : "";
  return `${SOURCE_NAMES[source] ?? source}${form}`;
}

/** Typed in by ollie, rather than read from an alert email or found on the web by Claude (D-164). */
export function typedIn(e: { readonly manual: boolean; readonly details: Record<string, unknown> }): boolean {
  return e.manual && e.details.via !== "email" && e.details.via !== "claude";
}

/** Who says so, for an entry of ollie's own that was not typed in, or a provider's event. */
export function eventOrigin(e: { readonly manual: boolean; readonly source: string; readonly sourceDescription: string | null; readonly details: Record<string, unknown> }): string {
  return e.manual ? (e.sourceDescription ?? "Not named") : eventSourceName(e.source, e.details);
}

export interface ManualEventInput {
  readonly securityIds: readonly string[];
  readonly kind: "announcement" | "shared_link";
  readonly category: EventCategory;
  readonly occurredOn: PlainDate;
  readonly title: string;
  readonly materiality: Materiality;
  readonly sourceDescription: string;
  readonly url?: string | null;
}

/** A row from a free public source, stored once per provider id. */
export interface ProviderEvent {
  readonly externalId: string;
  readonly kind: EventKind;
  readonly category: EventCategory;
  readonly occurredOn: PlainDate;
  readonly publishedAt: Date | null;
  readonly title: string;
  readonly materiality: Materiality;
  readonly url: string | null;
  readonly details: Record<string, unknown>;
  readonly securityIds: readonly string[];
}

export interface EventSecurity {
  readonly id: string;
  readonly ticker: string;
  readonly name: string;
  readonly exchangeCode: string;
}

export interface OrionEvent {
  readonly id: string;
  readonly kind: EventKind;
  readonly category: EventCategory;
  readonly occurredOn: PlainDate;
  readonly publishedAt: Date | null;
  readonly retrievedAt: Date;
  readonly title: string;
  readonly materiality: Materiality;
  readonly status: "active" | "withdrawn";
  readonly source: string;
  readonly sourceDescription: string | null;
  readonly url: string | null;
  readonly details: Record<string, unknown>;
  /** True for a row the user typed (they may delete it). */
  readonly manual: boolean;
  readonly securities: readonly EventSecurity[];
}

export class EventError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EventError";
  }
}

type EventRow = typeof events.$inferSelect;

const snapshot = (r: EventRow, securityIds: readonly string[]) => ({
  kind: r.kind,
  category: r.category,
  occurredOn: r.occurredOn,
  title: r.title,
  materiality: r.materiality,
  sourceDescription: r.sourceDescription,
  url: r.url,
  securityIds,
});

async function withSecurities(db: Database, rows: readonly EventRow[]): Promise<OrionEvent[]> {
  if (rows.length === 0) return [];
  const links = await db
    .select({ eventId: eventLinks.eventId, id: securities.id, ticker: securities.ticker, name: securities.name, exchangeCode: exchanges.code })
    .from(eventLinks)
    .innerJoin(securities, eq(eventLinks.securityId, securities.id))
    .innerJoin(exchanges, eq(securities.exchangeId, exchanges.id))
    .where(inArray(eventLinks.eventId, rows.map((r) => r.id)))
    .orderBy(securities.ticker);
  const byEvent = new Map<string, EventSecurity[]>();
  for (const l of links) byEvent.set(l.eventId, [...(byEvent.get(l.eventId) ?? []), { id: l.id, ticker: l.ticker, name: l.name, exchangeCode: l.exchangeCode }]);
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    category: r.category,
    occurredOn: plainDate(r.occurredOn),
    publishedAt: r.publishedAt,
    retrievedAt: r.retrievedAt,
    title: r.title,
    materiality: readMateriality(r.source, r.title, r.materiality),
    status: r.status,
    source: r.source,
    sourceDescription: r.sourceDescription,
    url: r.url,
    details: (r.details ?? {}) as Record<string, unknown>,
    manual: r.userId !== null,
    securities: byEvent.get(r.id) ?? [],
  }));
}

/**
 * Events a user can see (issue #199): their own typed entries plus rows from
 * free public sources. Rows from a personal-use source are seen only by the
 * licence holder (D-053). Typed entries are audited.
 */
export function eventsRepository(db: Database, userId: string) {
  const holder = sql`${userId} = (select u.id from users u order by u.created_at, u.id limit 1)`;
  const visible = or(
    eq(events.userId, userId),
    and(isNull(events.userId), or(notInArray(events.source, [...PERSONAL_LICENCE_EVENT_SOURCES]), holder)),
  );
  return {
    async addManual(input: ManualEventInput): Promise<OrionEvent> {
      return this.addOwned(input, { actor: "user", publishedAt: null });
    },

    /**
     * Stores one of the user's own events. `actor` "system" is for events Orion
     * makes from the user's private inputs (alert emails, issue #250); they are
     * owned and audited like typed entries.
     */
    async addOwned(input: ManualEventInput, options: { actor: "user" | "system"; publishedAt: Date | null; details?: Record<string, unknown> }): Promise<OrionEvent> {
      const title = input.title.trim();
      const sourceDescription = input.sourceDescription.trim();
      const url = input.url?.trim() || null;
      if (!title) throw new EventError("Enter the headline.");
      if (title.length > 300) throw new EventError("Use at most 300 characters for the headline.");
      if (!sourceDescription) throw new EventError("Say where you read it.");
      if (url && !url.startsWith("https://")) throw new EventError("The link must start with https://.");
      const securityIds = [...new Set(input.securityIds)];
      if (securityIds.length === 0) throw new EventError("Link the event to at least one security.");
      const id = await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(events)
          .values({ userId, kind: input.kind, category: input.category, occurredOn: input.occurredOn, publishedAt: options.publishedAt, details: options.details ?? {}, title, materiality: input.materiality, source: MANUAL_SOURCE, sourceDescription, url })
          .returning();
        await tx.insert(eventLinks).values(securityIds.map((securityId) => ({ eventId: row!.id, userId, securityId })));
        await tx.insert(auditLog).values({ userId, actor: options.actor, action: "create", entityType: "events", entityId: row!.id, after: snapshot(row!, securityIds) });
        return row!.id;
      });
      return (await this.get(id))!;
    },

    /** Deletes one of the user's typed entries (rows from public sources cannot be deleted). */
    async deleteManual(id: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const links = await tx.select({ securityId: eventLinks.securityId }).from(eventLinks).where(and(eq(eventLinks.eventId, id), eq(eventLinks.userId, userId)));
        const [row] = await tx
          .delete(events)
          .where(and(eq(events.userId, userId), eq(events.id, id)))
          .returning();
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "events", entityId: id, before: snapshot(row, links.flatMap((l) => (l.securityId ? [l.securityId] : []))) });
        return true;
      });
    },

    /**
     * Links an event the user can see (theirs or a public one) to one of their
     * entities: a theme, commodity, person or unlisted company (issue #253).
     * Returns false when the event or entity is not theirs to link; a repeat
     * link is a no-op.
     */
    async linkEntity(eventId: string, entityId: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [event] = await tx.select({ id: events.id }).from(events).where(and(visible, eq(events.id, eventId)));
        const [entity] = await tx.select({ id: entities.id }).from(entities).where(and(eq(entities.userId, userId), eq(entities.id, entityId)));
        if (!event || !entity) return false;
        const [link] = await tx.insert(eventLinks).values({ eventId, entityId, userId }).onConflictDoNothing().returning();
        if (link) {
          await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "event_links", entityId: link.id, after: { eventId, entityId } });
        }
        return true;
      });
    },

    /** Active events linked to one of the user's entities, newest first. */
    async forEntity(entityId: string, from: PlainDate, to: PlainDate): Promise<OrionEvent[]> {
      const rows = await db
        .select()
        .from(events)
        .where(
          and(
            visible,
            eq(events.status, "active"),
            gte(events.occurredOn, from),
            lte(events.occurredOn, to),
            inArray(events.id, db.select({ id: eventLinks.eventId }).from(eventLinks).where(and(eq(eventLinks.entityId, entityId), eq(eventLinks.userId, userId)))),
          ),
        )
        .orderBy(desc(events.occurredOn), desc(events.retrievedAt));
      return withSecurities(db, rows);
    },

    async get(id: string): Promise<OrionEvent | null> {
      const rows = await db.select().from(events).where(and(visible, eq(events.id, id)));
      return (await withSecurities(db, rows))[0] ?? null;
    },

    /** Active events that happened from `from` to `to` (inclusive), newest first; optionally only those about some securities. */
    async between(from: PlainDate, to: PlainDate, securityIds?: readonly string[]): Promise<OrionEvent[]> {
      if (securityIds && securityIds.length === 0) return [];
      const conditions = [visible, eq(events.status, "active"), gte(events.occurredOn, from), lte(events.occurredOn, to)];
      if (securityIds) {
        // Market-wide releases (e.g. an RBA cash rate change) concern every security, so they come with any filter.
        conditions.push(
          or(eq(events.kind, "macro_release"), inArray(events.id, db.select({ id: eventLinks.eventId }).from(eventLinks).where(inArray(eventLinks.securityId, [...securityIds])))),
        );
      }
      const rows = await db
        .select()
        .from(events)
        .where(and(...conditions))
        .orderBy(desc(events.occurredOn), desc(events.retrievedAt));
      return withSecurities(db, rows);
    },
  };
}

export type EventsRepository = ReturnType<typeof eventsRepository>;

/** Server jobs only: stores rows from a public source (shared market data). Returns how many were new. */
export function sharedEventsRepository(db: Database) {
  return {
    async record(source: string, items: readonly ProviderEvent[]): Promise<number> {
      if (source === MANUAL_SOURCE) throw new EventError("Provider events need a provider source.");
      let added = 0;
      for (const item of items) {
        if (item.securityIds.length === 0 && item.kind !== "macro_release") throw new EventError(`Event ${item.externalId} is not linked to a security.`);
        await db.transaction(async (tx) => {
          const [row] = await tx
            .insert(events)
            .values({
              userId: null,
              kind: item.kind,
              category: item.category,
              occurredOn: item.occurredOn,
              publishedAt: item.publishedAt,
              title: item.title.slice(0, 300),
              materiality: item.materiality,
              source,
              url: item.url,
              externalId: item.externalId,
              details: item.details,
            })
            .onConflictDoNothing({ target: [events.source, events.externalId], where: sql`external_id is not null` })
            .returning({ id: events.id });
          if (!row) return;
          added++;
          if (item.securityIds.length > 0) await tx.insert(eventLinks).values([...new Set(item.securityIds)].map((securityId) => ({ eventId: row.id, userId: null, securityId })));
        });
      }
      return added;
    },

    /** Which of these provider ids are already stored from `source`. */
    async known(source: string, externalIds: readonly string[]): Promise<Set<string>> {
      if (externalIds.length === 0) return new Set();
      const rows = await db
        .select({ id: events.externalId })
        .from(events)
        .where(and(eq(events.source, source), isNull(events.userId), inArray(events.externalId, [...externalIds])));
      return new Set(rows.flatMap((r) => (r.id ? [r.id] : [])));
    },

    /** Release time of the newest event stored from `source`, or null when none (where an incremental sync resumes). */
    async latestPublishedAt(source: string): Promise<Date | null> {
      const [row] = await db
        .select({ at: sql<Date | string | null>`max(${events.publishedAt})` })
        .from(events)
        .where(and(eq(events.source, source), isNull(events.userId)));
      return row?.at ? new Date(row.at) : null;
    },

    /** The newest event from `source` for each security (e.g. the last recorded short position), keyed by security id. */
    async latestBySecurity(source: string, kind: EventKind, securityIds: readonly string[]): Promise<Map<string, { occurredOn: PlainDate; details: Record<string, unknown> }>> {
      const out = new Map<string, { occurredOn: PlainDate; details: Record<string, unknown> }>();
      if (securityIds.length === 0) return out;
      const rows = await db
        .selectDistinctOn([eventLinks.securityId], { securityId: eventLinks.securityId, occurredOn: events.occurredOn, details: events.details })
        .from(eventLinks)
        .innerJoin(events, eq(events.id, eventLinks.eventId))
        .where(and(eq(events.source, source), eq(events.kind, kind), isNull(events.userId), eq(events.status, "active"), inArray(eventLinks.securityId, [...securityIds])))
        .orderBy(eventLinks.securityId, desc(events.occurredOn), desc(events.retrievedAt));
      for (const r of rows) if (r.securityId) out.set(r.securityId, { occurredOn: plainDate(r.occurredOn), details: (r.details ?? {}) as Record<string, unknown> });
      return out;
    },

    /**
     * Provider announcements of the given type codes (details.typeCode) on or
     * after `since`, one row per linked security, newest first. Used by the
     * ASX discovery follow-up (D-048) to find companies worth a look.
     */
    async announcementsByType(source: string, typeCodes: readonly string[], since: PlainDate): Promise<{ securityId: string; typeCode: string; occurredOn: PlainDate }[]> {
      if (typeCodes.length === 0) return [];
      const typeCode = sql<string>`${events.details}->>'typeCode'`;
      const rows = await db
        .select({ securityId: eventLinks.securityId, typeCode, occurredOn: events.occurredOn })
        .from(eventLinks)
        .innerJoin(events, eq(events.id, eventLinks.eventId))
        .where(and(eq(events.source, source), isNull(events.userId), eq(events.status, "active"), gte(events.occurredOn, since), inArray(typeCode, [...typeCodes])))
        .orderBy(desc(events.occurredOn));
      return rows.flatMap((r) => (r.securityId ? [{ securityId: r.securityId, typeCode: r.typeCode, occurredOn: plainDate(r.occurredOn) }] : []));
    },
  };
}

export type SharedEventsRepository = ReturnType<typeof sharedEventsRepository>;
