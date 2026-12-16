import { sql } from "drizzle-orm";
import { check, date, index, numeric, pgPolicy, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { currencyCheck, currencyCode, id, timestamps } from "./columns";
import { users } from "./core";
import { securities } from "./market";

// Watchlists (ARCHITECTURE §4, PRODUCT_SPEC §9, issue #46): securities ollie
// monitors without necessarily owning them. Items point at the one security
// master; prices, research status and valuations are read from their own
// stores, never copied here. User-owned with row-level security.

const ownRows = (table: string, userId: unknown) => {
  const own = sql`${userId} = ${authUid}`;
  return [
    pgPolicy(`${table}_select_own`, { for: "select", to: authenticatedRole, using: own }),
    pgPolicy(`${table}_insert_own`, { for: "insert", to: authenticatedRole, withCheck: own }),
    pgPolicy(`${table}_update_own`, { for: "update", to: authenticatedRole, using: own, withCheck: own }),
    pgPolicy(`${table}_delete_own`, { for: "delete", to: authenticatedRole, using: own }),
  ];
};

export const watchlists = pgTable(
  "watchlists",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("watchlists_user_name_uq").on(t.userId, t.name),
    check("watchlists_name_length", sql`char_length(btrim(name)) between 1 and 80`),
    ...ownRows("watchlists", t.userId),
  ],
).enableRLS();

/**
 * One security on one watchlist. `note` is ollie's short reason for watching it;
 * the investment thesis itself is versioned in the research store (B8), not here.
 * `entry_price` (the price ollie would buy at) and `target_price` are ollie's own
 * figures in `price_currency`, not market data. `added_on` is the Sydney date
 * the security joined the list (from the broker's export when imported).
 */
export const watchlistItems = pgTable(
  "watchlist_items",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    watchlistId: uuid("watchlist_id")
      .notNull()
      .references(() => watchlists.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    note: text("note"),
    addedOn: date("added_on")
      .notNull()
      .default(sql`(now() at time zone 'Australia/Sydney')::date`),
    entryPrice: numeric("entry_price"),
    targetPrice: numeric("target_price"),
    priceCurrency: currencyCode("price_currency"),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("watchlist_items_list_security_uq").on(t.watchlistId, t.securityId),
    index("watchlist_items_user_security_idx").on(t.userId, t.securityId),
    check("watchlist_items_note_length", sql`note is null or char_length(note) <= 500`),
    check("watchlist_items_prices_positive", sql`(entry_price is null or entry_price > 0) and (target_price is null or target_price > 0)`),
    check("watchlist_items_price_currency", sql`(entry_price is null and target_price is null) or price_currency is not null`),
    check("watchlist_items_price_currency_format", currencyCheck("price_currency")),
    ...ownRows("watchlist_items", t.userId),
  ],
).enableRLS();
