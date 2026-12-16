import { sql } from "drizzle-orm";
import { check, index, integer, pgPolicy, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id, timestamps } from "./columns";
import { users } from "./core";
import { securities } from "./market";

// Comparisons (PRODUCT_SPEC §6, roadmap C1, D-024): a named set of two or more
// securities compared side by side. Members point at the one security master;
// financial figures are read from the financial-data store, never copied here.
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

export const comparisonSets = pgTable(
  "comparison_sets",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** What ollie wants to learn from the comparison, e.g. "Which miner has the stronger balance sheet?". */
    purpose: text("purpose"),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("comparison_sets_user_name_uq").on(t.userId, t.name),
    check("comparison_sets_name_length", sql`char_length(btrim(name)) between 1 and 80`),
    check("comparison_sets_purpose_length", sql`purpose is null or char_length(purpose) <= 500`),
    ...ownRows("comparison_sets", t.userId),
  ],
).enableRLS();

/**
 * One security in a comparison set. `position` orders the columns; the first
 * member is the reference company whose fiscal years anchor period alignment.
 */
export const comparisonSetMembers = pgTable(
  "comparison_set_members",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    comparisonSetId: uuid("comparison_set_id")
      .notNull()
      .references(() => comparisonSets.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    position: integer("position").notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("comparison_set_members_set_security_uq").on(t.comparisonSetId, t.securityId),
    uniqueIndex("comparison_set_members_set_position_uq").on(t.comparisonSetId, t.position),
    index("comparison_set_members_user_security_idx").on(t.userId, t.securityId),
    check("comparison_set_members_position_range", sql`position between 0 and 9`),
    ...ownRows("comparison_set_members", t.userId),
  ],
).enableRLS();
