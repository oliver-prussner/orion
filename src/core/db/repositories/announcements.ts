import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { plainDate, type PlainDate } from "@/core/finance";
import * as schema from "../schema";
import { announcements, auditLog, exchanges, securities } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export const ANNOUNCEMENT_CATEGORIES = ["results", "periodic_report", "dividend", "capital", "takeover", "guidance", "governance", "other"] as const;
export type AnnouncementCategory = (typeof ANNOUNCEMENT_CATEGORIES)[number];
export const MANUAL_SOURCE = "manual";

export interface ManualAnnouncementInput {
  readonly securityId: string;
  readonly publishedDate: PlainDate;
  readonly headline: string;
  readonly category: AnnouncementCategory;
  readonly priceSensitive: boolean;
  readonly sourceDescription: string;
  readonly url?: string | null;
}

/** A filing from a free public source, stored once per provider id. */
export interface ProviderFiling {
  readonly externalId: string;
  readonly publishedDate: PlainDate;
  readonly headline: string;
  readonly category: AnnouncementCategory;
  readonly priceSensitive: boolean;
  readonly formType: string;
  readonly url: string | null;
  readonly acceptedAt: Date | null;
}

export interface Announcement {
  readonly id: string;
  readonly securityId: string;
  readonly ticker: string;
  readonly securityName: string;
  readonly exchangeCode: string;
  readonly publishedDate: PlainDate;
  readonly headline: string;
  readonly category: AnnouncementCategory;
  readonly priceSensitive: boolean;
  readonly source: string;
  readonly sourceDescription: string | null;
  readonly url: string | null;
  readonly formType: string | null;
  /** True for an entry the user typed (they may delete it). */
  readonly manual: boolean;
  readonly createdAt: Date;
}

export class AnnouncementError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AnnouncementError";
  }
}

const select = (db: Database) =>
  db
    .select({ a: announcements, ticker: securities.ticker, name: securities.name, exchangeCode: exchanges.code })
    .from(announcements)
    .innerJoin(securities, eq(announcements.securityId, securities.id))
    .innerJoin(exchanges, eq(securities.exchangeId, exchanges.id));

type Row = Awaited<ReturnType<ReturnType<typeof select>["where"]>>[number];

const toAnnouncement = (r: Row): Announcement => ({
  id: r.a.id,
  securityId: r.a.securityId,
  ticker: r.ticker,
  securityName: r.name,
  exchangeCode: r.exchangeCode,
  publishedDate: plainDate(r.a.publishedDate),
  headline: r.a.headline,
  category: r.a.category,
  priceSensitive: r.a.priceSensitive,
  source: r.a.source,
  sourceDescription: r.a.sourceDescription,
  url: r.a.url,
  formType: r.a.formType,
  manual: r.a.userId !== null,
  createdAt: r.a.createdAt,
});

const snapshot = (r: typeof announcements.$inferSelect) => ({
  securityId: r.securityId,
  publishedDate: r.publishedDate,
  headline: r.headline,
  category: r.category,
  priceSensitive: r.priceSensitive,
  sourceDescription: r.sourceDescription,
  url: r.url,
});

/**
 * Announcements a user can see (roadmap C6, issue #101): their own typed
 * entries plus filings from free public sources. Typed entries are audited.
 */
export function announcementsRepository(db: Database, userId: string) {
  const visible = or(isNull(announcements.userId), eq(announcements.userId, userId));
  return {
    async addManual(input: ManualAnnouncementInput): Promise<Announcement> {
      const headline = input.headline.trim();
      const sourceDescription = input.sourceDescription.trim();
      const url = input.url?.trim() || null;
      if (!headline) throw new AnnouncementError("Enter the headline.");
      if (headline.length > 300) throw new AnnouncementError("Use at most 300 characters for the headline.");
      if (!sourceDescription) throw new AnnouncementError("Say where you read it.");
      if (url && !url.startsWith("https://")) throw new AnnouncementError("The link must start with https://.");
      const id = await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(announcements)
          .values({ userId, securityId: input.securityId, publishedDate: input.publishedDate, headline, category: input.category, priceSensitive: input.priceSensitive, source: MANUAL_SOURCE, sourceDescription, url })
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "announcements", entityId: row!.id, after: snapshot(row!) });
        return row!.id;
      });
      return (await this.get(id))!;
    },

    /** Deletes one of the user's typed entries (provider filings cannot be deleted). */
    async deleteManual(id: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx.delete(announcements).where(and(eq(announcements.userId, userId), eq(announcements.id, id))).returning();
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "announcements", entityId: id, before: snapshot(row) });
        return true;
      });
    },

    async get(id: string): Promise<Announcement | null> {
      const [row] = await select(db).where(and(visible, eq(announcements.id, id)));
      return row ? toAnnouncement(row) : null;
    },

    /** Announcements released from `from` to `to` (inclusive), newest first; optionally only some securities. */
    async between(from: PlainDate, to: PlainDate, securityIds?: readonly string[]): Promise<Announcement[]> {
      if (securityIds && securityIds.length === 0) return [];
      const conditions = [visible, gte(announcements.publishedDate, from), lte(announcements.publishedDate, to)];
      if (securityIds) conditions.push(inArray(announcements.securityId, [...securityIds]));
      const rows = await select(db)
        .where(and(...conditions))
        .orderBy(desc(announcements.publishedDate), desc(announcements.createdAt));
      return rows.map(toAnnouncement);
    },
  };
}

export type AnnouncementsRepository = ReturnType<typeof announcementsRepository>;

/** Server jobs only: stores provider filings (shared public data). Returns how many were new. */
export function filingsRepository(db: Database) {
  return {
    async record(securityId: string, source: string, filings: readonly ProviderFiling[]): Promise<number> {
      if (source === MANUAL_SOURCE) throw new AnnouncementError("Provider filings need a provider source.");
      if (filings.length === 0) return 0;
      const rows = await db
        .insert(announcements)
        .values(
          filings.map((f) => ({
            userId: null,
            securityId,
            publishedDate: f.publishedDate,
            headline: f.headline,
            category: f.category,
            priceSensitive: f.priceSensitive,
            source,
            url: f.url,
            externalId: f.externalId,
            formType: f.formType,
            acceptedAt: f.acceptedAt,
          })),
        )
        .onConflictDoNothing({ target: [announcements.source, announcements.externalId], where: sql`external_id is not null` })
        .returning({ id: announcements.id });
      return rows.length;
    },
  };
}

export type FilingsRepository = ReturnType<typeof filingsRepository>;
