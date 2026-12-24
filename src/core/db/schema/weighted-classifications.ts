import { sql } from "drizzle-orm";
import { check, index, integer, numeric, pgPolicy, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id, timestamps } from "./columns";
import { users } from "./core";
import { securities } from "./market";

// Weighted classifications (issue #240): ollie's own trees such as
// "Commodity" or "Region", whose categories can have a target share, and a
// holding split across categories by weight (a miner 60% gold, 40% copper).
// User-owned with row-level security; every change is audited.

const own = (userId: unknown) => sql`${userId} = ${authUid}`;
const policies = (name: string, userId: unknown) => [
  pgPolicy(`${name}_select_own`, { for: "select", to: authenticatedRole, using: own(userId) }),
  pgPolicy(`${name}_insert_own`, { for: "insert", to: authenticatedRole, withCheck: own(userId) }),
  pgPolicy(`${name}_update_own`, { for: "update", to: authenticatedRole, using: own(userId), withCheck: own(userId) }),
  pgPolicy(`${name}_delete_own`, { for: "delete", to: authenticatedRole, using: own(userId) }),
];

export const classificationTrees = pgTable(
  "classification_trees",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    ...timestamps(),
  },
  (t) => [
    check("classification_trees_name_length", sql`length(btrim(${t.name})) between 1 and 60`),
    uniqueIndex("classification_trees_user_name_uq").on(t.userId, t.name),
    ...policies("classification_trees", t.userId),
  ],
).enableRLS();

export const classificationCategories = pgTable(
  "classification_categories",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    treeId: uuid("tree_id")
      .notNull()
      .references(() => classificationTrees.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull(),
    /** Target share of the portfolio, 0 to 1; null when none is set. */
    target: numeric("target"),
    ...timestamps(),
  },
  (t) => [
    check("classification_categories_name_length", sql`length(btrim(${t.name})) between 1 and 60`),
    check("classification_categories_target_range", sql`${t.target} is null or (${t.target} >= 0 and ${t.target} <= 1)`),
    uniqueIndex("classification_categories_tree_name_uq").on(t.treeId, t.name),
    ...policies("classification_categories", t.userId),
  ],
).enableRLS();

export const classificationWeights = pgTable(
  "classification_weights",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => classificationCategories.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    /** Share of the holding in this category, above 0 and at most 1. */
    weight: numeric("weight").notNull(),
    ...timestamps(),
  },
  (t) => [
    check("classification_weights_weight_range", sql`${t.weight} > 0 and ${t.weight} <= 1`),
    uniqueIndex("classification_weights_category_security_uq").on(t.categoryId, t.securityId),
    index("classification_weights_user_security_idx").on(t.userId, t.securityId),
    ...policies("classification_weights", t.userId),
  ],
).enableRLS();
