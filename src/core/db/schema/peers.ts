import { sql } from "drizzle-orm";
import { check, index, integer, pgPolicy, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id, timestamps } from "./columns";
import { users } from "./core";
import { securities } from "./market";

// Peer sets (PRODUCT_SPEC §5 "peer selection with reasons", roadmap C2, issue #89):
// one list of comparable companies per company, each with the reason it was
// chosen. Used by comparables valuation and comparisons. Editable; a valuation
// version stores a copy of the peers it used, so later edits never change it.
// User-owned with row-level security.

const ownRows = (table: string, userId: unknown) => {
  const own = sql`${userId} = ${authUid}`;
  return [
    pgPolicy(`${table}_select_own`, { for: "select", to: authenticatedRole, using: own }),
    pgPolicy(`${table}_insert_own`, { for: "insert", to: authenticatedRole, withCheck: own }),
    pgPolicy(`${table}_update_own`, { for: "update", to: authenticatedRole, using: own, withCheck: own }),
    pgPolicy(`${table}_delete_own`, { for: "delete", to: authenticatedRole, using: own }),
  ];
};

export const peerSets = pgTable(
  "peer_sets",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The company the peers are compared with. */
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    /** How the peers were picked overall, e.g. "ASX-listed gold miners with one main mine". */
    notes: text("notes"),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("peer_sets_user_security_uq").on(t.userId, t.securityId),
    check("peer_sets_notes_length", sql`notes is null or char_length(notes) <= 1000`),
    ...ownRows("peer_sets", t.userId),
  ],
).enableRLS();

export const peerSetMembers = pgTable(
  "peer_set_members",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    peerSetId: uuid("peer_set_id")
      .notNull()
      .references(() => peerSets.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    /** Why this company is a fair comparison (required). */
    reason: text("reason").notNull(),
    position: integer("position").notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("peer_set_members_set_security_uq").on(t.peerSetId, t.securityId),
    uniqueIndex("peer_set_members_set_position_uq").on(t.peerSetId, t.position),
    index("peer_set_members_user_security_idx").on(t.userId, t.securityId),
    check("peer_set_members_reason_length", sql`char_length(btrim(reason)) between 1 and 300`),
    check("peer_set_members_position_range", sql`position between 0 and 19`),
    ...ownRows("peer_set_members", t.userId),
  ],
).enableRLS();
