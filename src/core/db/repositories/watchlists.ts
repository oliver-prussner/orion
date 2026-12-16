import { and, asc, count, desc, eq, inArray, lte } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { auditLog, exchanges, pricesDaily, securities, watchlistItems, watchlists } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type WatchlistRow = typeof watchlists.$inferSelect;
export type WatchlistItemRow = typeof watchlistItems.$inferSelect;
export type SecurityRow = typeof securities.$inferSelect;

export interface WatchlistSummary extends WatchlistRow {
  itemCount: number;
}

/** A stored end-of-day close, exactly as the price store holds it. */
export interface StoredClose {
  date: string;
  close: string;
  currency: string;
  provider: string;
}

export interface WatchlistItemView {
  item: WatchlistItemRow;
  security: SecurityRow;
  exchangeCode: string;
  /** Latest stored close; null while no price has been loaded for the security. */
  latestClose: StoredClose | null;
  /** Last stored close on or before the day the item was added (Sydney date); null when none. */
  closeWhenAdded: StoredClose | null;
}

export class WatchlistNotFoundError extends Error {
  constructor(id: string) {
    super(`Watchlist ${id} not found`);
    this.name = "WatchlistNotFoundError";
  }
}

/** JSON-safe copy of a row for the audit log (dates become ISO strings). */
function snapshot(row: object): Record<string, unknown> {
  return JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
}

/** The calendar date in Sydney on which `at` fell (watchlist dates are ollie's local dates). */
export function sydneyDate(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

const closeColumns = {
  securityId: pricesDaily.securityId,
  date: pricesDaily.date,
  close: pricesDaily.close,
  currency: pricesDaily.currency,
  provider: pricesDaily.provider,
};

/**
 * Watchlists and their items for one user. Every query filters by `userId`
 * (CLAUDE.md §4) and every change writes an audit entry in the same database
 * transaction. Prices are only read here; the price store is filled by the
 * nightly price sync.
 */
export function watchlistsRepository(db: Database, userId: string) {
  async function ownList(tx: Database, id: string): Promise<WatchlistRow | null> {
    const [row] = await tx.select().from(watchlists).where(and(eq(watchlists.userId, userId), eq(watchlists.id, id)));
    return row ?? null;
  }

  return {
    async createWatchlist(input: { name: string; description?: string | null }): Promise<WatchlistRow> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(watchlists)
          .values({ userId, name: input.name, description: input.description ?? null })
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "watchlists", entityId: row!.id, after: snapshot(row!) });
        return row!;
      });
    },

    /** The user's watchlists by name, with how many securities each holds. */
    async listWatchlists(): Promise<WatchlistSummary[]> {
      const rows = await db
        .select({ list: watchlists, itemCount: count(watchlistItems.id) })
        .from(watchlists)
        .leftJoin(watchlistItems, eq(watchlistItems.watchlistId, watchlists.id))
        .where(eq(watchlists.userId, userId))
        .groupBy(watchlists.id)
        .orderBy(asc(watchlists.name));
      return rows.map((r) => ({ ...r.list, itemCount: Number(r.itemCount) }));
    },

    async getWatchlist(id: string): Promise<WatchlistRow | null> {
      return ownList(db, id);
    },

    async updateWatchlist(id: string, input: { name: string; description?: string | null }): Promise<WatchlistRow | null> {
      return db.transaction(async (tx) => {
        const before = await ownList(tx, id);
        if (!before) return null;
        const [row] = await tx
          .update(watchlists)
          .set({ name: input.name, description: input.description ?? null })
          .where(and(eq(watchlists.userId, userId), eq(watchlists.id, id)))
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "watchlists", entityId: id, before: snapshot(before), after: snapshot(row!) });
        return row!;
      });
    },

    /** Deletes a watchlist and its items; the audit log keeps a copy of each. */
    async deleteWatchlist(id: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const items = await tx
          .delete(watchlistItems)
          .where(and(eq(watchlistItems.userId, userId), eq(watchlistItems.watchlistId, id)))
          .returning();
        const [row] = await tx
          .delete(watchlists)
          .where(and(eq(watchlists.userId, userId), eq(watchlists.id, id)))
          .returning();
        if (!row) return false;
        await tx.insert(auditLog).values([
          ...items.map((item) => ({ userId, actor: "user" as const, action: "delete" as const, entityType: "watchlist_items", entityId: item.id, before: snapshot(item), context: `watchlist ${id} deleted` })),
          { userId, actor: "user" as const, action: "delete" as const, entityType: "watchlists", entityId: id, before: snapshot(row) },
        ]);
        return true;
      });
    },

    /** Adds a security to one of the user's watchlists. Throws WatchlistNotFoundError for someone else's list. */
    async addItem(input: { watchlistId: string; securityId: string; note?: string | null }): Promise<WatchlistItemRow> {
      return db.transaction(async (tx) => {
        if (!(await ownList(tx, input.watchlistId))) throw new WatchlistNotFoundError(input.watchlistId);
        const [row] = await tx
          .insert(watchlistItems)
          .values({ userId, watchlistId: input.watchlistId, securityId: input.securityId, note: input.note ?? null })
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "watchlist_items", entityId: row!.id, after: snapshot(row!) });
        return row!;
      });
    },

    async updateItemNote(itemId: string, note: string | null): Promise<WatchlistItemRow | null> {
      return db.transaction(async (tx) => {
        const [before] = await tx.select().from(watchlistItems).where(and(eq(watchlistItems.userId, userId), eq(watchlistItems.id, itemId)));
        if (!before) return null;
        const [row] = await tx
          .update(watchlistItems)
          .set({ note })
          .where(and(eq(watchlistItems.userId, userId), eq(watchlistItems.id, itemId)))
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "watchlist_items", entityId: itemId, before: snapshot(before), after: snapshot(row!) });
        return row!;
      });
    },

    async removeItem(itemId: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .delete(watchlistItems)
          .where(and(eq(watchlistItems.userId, userId), eq(watchlistItems.id, itemId)))
          .returning();
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "watchlist_items", entityId: itemId, before: snapshot(row) });
        return true;
      });
    },

    /**
     * The items of one of the user's watchlists, oldest first, with each
     * security, its latest stored close and the close on the day it was added.
     */
    async listItems(watchlistId: string): Promise<WatchlistItemView[]> {
      const rows = await db
        .select({ item: watchlistItems, security: securities, exchangeCode: exchanges.code })
        .from(watchlistItems)
        .innerJoin(securities, eq(securities.id, watchlistItems.securityId))
        .innerJoin(exchanges, eq(exchanges.id, securities.exchangeId))
        .where(and(eq(watchlistItems.userId, userId), eq(watchlistItems.watchlistId, watchlistId)))
        .orderBy(asc(watchlistItems.createdAt), asc(watchlistItems.id));
      if (rows.length === 0) return [];

      const securityIds = [...new Set(rows.map((r) => r.security.id))];
      // Latest close per security; where providers disagree on a day, the most recently retrieved wins.
      const latest = await db
        .selectDistinctOn([pricesDaily.securityId], closeColumns)
        .from(pricesDaily)
        .where(inArray(pricesDaily.securityId, securityIds))
        .orderBy(pricesDaily.securityId, desc(pricesDaily.date), desc(pricesDaily.retrievedAt));
      const latestBySecurity = new Map(latest.map((r) => [r.securityId, r]));

      const whenAdded = await Promise.all(
        rows.map(async (r) => {
          const [row] = await db
            .select(closeColumns)
            .from(pricesDaily)
            .where(and(eq(pricesDaily.securityId, r.security.id), lte(pricesDaily.date, sydneyDate(r.item.createdAt))))
            .orderBy(desc(pricesDaily.date), desc(pricesDaily.retrievedAt))
            .limit(1);
          return row ?? null;
        }),
      );

      const strip = (r: (typeof latest)[number] | null | undefined): StoredClose | null =>
        r ? { date: r.date, close: r.close, currency: r.currency, provider: r.provider } : null;
      return rows.map((r, i) => ({
        item: r.item,
        security: r.security,
        exchangeCode: r.exchangeCode,
        latestClose: strip(latestBySecurity.get(r.security.id)),
        closeWhenAdded: strip(whenAdded[i]),
      }));
    },
  };
}

export type WatchlistsRepository = ReturnType<typeof watchlistsRepository>;
