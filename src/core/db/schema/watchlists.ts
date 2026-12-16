import { sql } from "drizzle-orm";
import { check, index, pgPolicy, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id, timestamps } from "./columns";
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
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("watchlist_items_list_security_uq").on(t.watchlistId, t.securityId),
    index("watchlist_items_user_security_idx").on(t.userId, t.securityId),
    check("watchlist_items_note_length", sql`note is null or char_length(note) <= 500`),
    ...ownRows("watchlist_items", t.userId),
  ],
).enableRLS();
