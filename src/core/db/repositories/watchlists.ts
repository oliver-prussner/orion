import { and, asc, count, eq, inArray, isNotNull, or, type SQL } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { auditLog, exchanges, securities, transactions, watchlistItems, watchlists } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type WatchlistRow = typeof watchlists.$inferSelect;
export type WatchlistItemRow = typeof watchlistItems.$inferSelect;
export type SecurityRow = typeof securities.$inferSelect;

export interface WatchlistSummary extends WatchlistRow {
  itemCount: number;
}

export interface WatchlistItemView {
  item: WatchlistItemRow;
  security: SecurityRow;
  exchangeCode: string;
}

/** Fields of an item the user sets. Prices are plain decimal strings in `priceCurrency`. */
export interface WatchlistItemFields {
  note?: string | null;
  entryPrice?: string | null;
  targetPrice?: string | null;
  priceCurrency?: string | null;
}

export interface NewWatchlistItem extends WatchlistItemFields {
  watchlistId: string;
  securityId: string;
  /** Sydney date the security joined the list; defaults to today. */
  addedOn?: string;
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

/**
 * Watchlists and their items for one user. Every query filters by `userId`
 * (CLAUDE.md §4) and every change writes an audit entry in the same database
 * transaction.
 */
export function watchlistsRepository(db: Database, userId: string) {
  async function ownList(tx: Database, id: string): Promise<WatchlistRow | null> {
    const [row] = await tx.select().from(watchlists).where(and(eq(watchlists.userId, userId), eq(watchlists.id, id)));
    return row ?? null;
  }

  function itemViews(which?: SQL): Promise<WatchlistItemView[]> {
    return db
      .select({ item: watchlistItems, security: securities, exchangeCode: exchanges.code })
      .from(watchlistItems)
      .innerJoin(securities, eq(securities.id, watchlistItems.securityId))
      .innerJoin(exchanges, eq(exchanges.id, securities.exchangeId))
      .where(and(eq(watchlistItems.userId, userId), which))
      .orderBy(asc(watchlistItems.createdAt), asc(watchlistItems.id));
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
    async addItem(input: NewWatchlistItem, context?: string): Promise<WatchlistItemRow> {
      return db.transaction(async (tx) => {
        if (!(await ownList(tx, input.watchlistId))) throw new WatchlistNotFoundError(input.watchlistId);
        const [row] = await tx
          .insert(watchlistItems)
          .values({
            userId,
            watchlistId: input.watchlistId,
            securityId: input.securityId,
            note: input.note ?? null,
            entryPrice: input.entryPrice ?? null,
            targetPrice: input.targetPrice ?? null,
            priceCurrency: input.priceCurrency ?? null,
            ...(input.addedOn ? { addedOn: input.addedOn } : {}),
          })
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "watchlist_items", entityId: row!.id, after: snapshot(row!), context });
        return row!;
      });
    },

    /** Changes the note and prices of an item; fields left undefined keep their value. */
    async updateItem(itemId: string, fields: WatchlistItemFields): Promise<WatchlistItemRow | null> {
      return db.transaction(async (tx) => {
        const [before] = await tx.select().from(watchlistItems).where(and(eq(watchlistItems.userId, userId), eq(watchlistItems.id, itemId)));
        if (!before) return null;
        const set: WatchlistItemFields = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
        // Prices are in the security's trading currency unless the caller says otherwise.
        if ((set.entryPrice || set.targetPrice) && set.priceCurrency === undefined) {
          const [sec] = await tx.select({ currency: securities.currency }).from(securities).where(eq(securities.id, before.securityId));
          set.priceCurrency = sec!.currency;
        }
        const [row] = await tx
          .update(watchlistItems)
          .set(set)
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

    /** The items of one of the user's watchlists, oldest first, with each security and its exchange. */
    async listItems(watchlistId: string): Promise<WatchlistItemView[]> {
      return itemViews(eq(watchlistItems.watchlistId, watchlistId));
    },

    /** The items of every watchlist in one read, oldest first; `item.watchlistId` says which list. */
    async listAllItems(): Promise<WatchlistItemView[]> {
      return itemViews();
    },
  };
}

export type WatchlistsRepository = ReturnType<typeof watchlistsRepository>;

/** A security Orion follows announcements for. */
export interface TrackedSecurity {
  securityId: string;
  exchange: string;
  ticker: string;
  isin: string | null;
}

/**
 * Every active security any user holds or has held (it appears in a
 * transaction, including the new side of a takeover) or has on a watchlist,
 * once each, by exchange and ticker. Server jobs only: it reads across users
 * and returns no user data, just which listings to follow. Securities sold out
 * stay tracked; that costs nothing per filing and keeps their history whole.
 */
export async function trackedSecurities(db: Database): Promise<TrackedSecurity[]> {
  const rows = await db
    .select({ securityId: securities.id, exchange: exchanges.code, ticker: securities.ticker, isin: securities.isin })
    .from(securities)
    .innerJoin(exchanges, eq(exchanges.id, securities.exchangeId))
    .where(
      and(
        eq(securities.status, "active"),
        or(
          inArray(securities.id, db.select({ id: transactions.securityId }).from(transactions).where(isNotNull(transactions.securityId))),
          inArray(securities.id, db.select({ id: transactions.relatedSecurityId }).from(transactions).where(isNotNull(transactions.relatedSecurityId))),
          inArray(securities.id, db.select({ id: watchlistItems.securityId }).from(watchlistItems)),
        ),
      ),
    )
    .orderBy(asc(exchanges.code), asc(securities.ticker));
  return rows;
}

/** Securities one user holds, has traded or watches: ones discovery should not suggest as new (issue #203). */
export async function followedSecurityIds(db: Database, userId: string): Promise<Set<string>> {
  const [traded, related, watched] = await Promise.all([
    db.selectDistinct({ id: transactions.securityId }).from(transactions).where(and(eq(transactions.userId, userId), isNotNull(transactions.securityId))),
    db.selectDistinct({ id: transactions.relatedSecurityId }).from(transactions).where(and(eq(transactions.userId, userId), isNotNull(transactions.relatedSecurityId))),
    db.selectDistinct({ id: watchlistItems.securityId }).from(watchlistItems).where(eq(watchlistItems.userId, userId)),
  ]);
  return new Set([...traded, ...related, ...watched].flatMap((r) => (r.id ? [r.id] : [])));
}
