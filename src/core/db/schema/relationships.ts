import { sql } from "drizzle-orm";
import { check, date, index, pgEnum, pgPolicy, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id, timestamps } from "./columns";
import { users } from "./core";
import { evidenceCategoryEnum, sources } from "./evidence";
import { securities } from "./market";

// Entities and relationships (ARCHITECTURE §12.2, issue #204): themes,
// industries, people, commodities, macro series and unlisted companies beside
// the security master, and dated, sourced links between them and securities
// (competitor_of, supplier_to, customer_of, exposed_to, director_of). Later,
// events on one company reach theses on related companies through these links.
// User-owned with row-level security; every change is audited. Point-in-time
// (§12.7): a link records when it held (valid_from, valid_to) and when Orion
// learned it (created_at); ending a link sets valid_to and keeps the row.

const ownRows = (table: string, userId: unknown) => {
  const own = sql`${userId} = ${authUid}`;
  return [
    pgPolicy(`${table}_select_own`, { for: "select", to: authenticatedRole, using: own }),
    pgPolicy(`${table}_insert_own`, { for: "insert", to: authenticatedRole, withCheck: own }),
    pgPolicy(`${table}_update_own`, { for: "update", to: authenticatedRole, using: own, withCheck: own }),
    pgPolicy(`${table}_delete_own`, { for: "delete", to: authenticatedRole, using: own }),
  ];
};

export const entityKindEnum = pgEnum("entity_kind", ["theme", "industry", "person", "commodity", "macro_series", "private_company"]);

export const relationshipKindEnum = pgEnum("relationship_kind", ["competitor_of", "supplier_to", "customer_of", "exposed_to", "director_of"]);

export const entities = pgTable(
  "entities",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: entityKindEnum("kind").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("entities_user_kind_name_uq").on(t.userId, t.kind, sql`lower(${t.name})`),
    check("entities_name_length", sql`char_length(btrim(name)) between 1 and 200`),
    check("entities_description_length", sql`description is null or char_length(description) <= 1000`),
    ...ownRows("entities", t.userId),
  ],
).enableRLS();

export const relationships = pgTable(
  "relationships",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: relationshipKindEnum("kind").notNull(),
    /** Exactly one of the two "from" columns is set, and one of the two "to" columns. */
    fromSecurityId: uuid("from_security_id").references(() => securities.id),
    fromEntityId: uuid("from_entity_id").references(() => entities.id, { onDelete: "cascade" }),
    toSecurityId: uuid("to_security_id").references(() => securities.id),
    toEntityId: uuid("to_entity_id").references(() => entities.id, { onDelete: "cascade" }),
    /** Evidence category of the link (PRODUCT_SPEC §3); factual categories need a source. */
    category: evidenceCategoryEnum("category").notNull(),
    sourceId: uuid("source_id").references(() => sources.id, { onDelete: "restrict" }),
    note: text("note"),
    /** When the link started to hold, if known. */
    validFrom: date("valid_from"),
    /** When it stopped holding; null while it still holds. */
    validTo: date("valid_to"),
    ...timestamps(),
  },
  (t) => [
    check("relationships_one_from", sql`num_nonnulls(from_security_id, from_entity_id) = 1`),
    check("relationships_one_to", sql`num_nonnulls(to_security_id, to_entity_id) = 1`),
    check("relationships_not_self", sql`from_security_id is distinct from to_security_id or from_security_id is null`),
    check("relationships_not_self_entity", sql`from_entity_id is distinct from to_entity_id or from_entity_id is null`),
    check("relationships_dates", sql`valid_to is null or valid_from is null or valid_to >= valid_from`),
    check("relationships_factual_needs_source", sql`source_id is not null or category in ('orion_assumption', 'analytical_inference', 'speculation')`),
    check("relationships_note_length", sql`note is null or char_length(note) <= 1000`),
    index("relationships_user_from_security_idx").on(t.userId, t.fromSecurityId),
    index("relationships_user_to_security_idx").on(t.userId, t.toSecurityId),
    index("relationships_from_entity_idx").on(t.fromEntityId),
    index("relationships_to_entity_idx").on(t.toEntityId),
    ...ownRows("relationships", t.userId),
  ],
).enableRLS();
