import { sql } from "drizzle-orm";
import { check, date, pgPolicy, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id, timestamps } from "./columns";
import { users } from "./core";
import { securities } from "./market";

// Sector per security (roadmap B5, issue #37). No free provider gives ASX
// sectors (D-030), so ollie sets them by hand. One of the 11 GICS sector names.
// User-owned with row-level security; every change is audited.

export const SECTORS = [
  "Communication Services",
  "Consumer Discretionary",
  "Consumer Staples",
  "Energy",
  "Financials",
  "Health Care",
  "Industrials",
  "Information Technology",
  "Materials",
  "Real Estate",
  "Utilities",
] as const;

const own = (userId: unknown) => sql`${userId} = ${authUid}`;

export const securitySectors = pgTable(
  "security_sectors",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    sector: text("sector").notNull(),
    /** Where the classification came from; "manual" when ollie set it. */
    source: text("source").notNull().default("manual"),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("security_sectors_user_security_uq").on(t.userId, t.securityId),
    check("security_sectors_sector", sql.raw(`sector in (${SECTORS.map((s) => `'${s}'`).join(", ")})`)),
    check("security_sectors_source_length", sql`char_length(btrim(source)) between 1 and 100`),
    pgPolicy("security_sectors_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("security_sectors_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("security_sectors_update_own", { for: "update", to: authenticatedRole, using: own(t.userId), withCheck: own(t.userId) }),
    pgPolicy("security_sectors_delete_own", { for: "delete", to: authenticatedRole, using: own(t.userId) }),
  ],
).enableRLS();

/**
 * Classifications every user shares (issue #257), filled by jobs from public
 * sources such as SEC industry codes. A user's own row in security_sectors
 * overrides the shared sector. Reference data: no user_id, read by any signed-in
 * user, written only by the server connection.
 */
export const CLASSIFICATION_SCHEMES = ["gics_sector"] as const;

export const securityClassifications = pgTable(
  "security_classifications",
  {
    id: id(),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id, { onDelete: "cascade" }),
    scheme: text("scheme").notNull(),
    value: text("value").notNull(),
    /** Where it came from, e.g. "SEC SIC 3571 (Electronic Computers)". */
    source: text("source").notNull(),
    /** Date the source gave this classification. */
    asOf: date("as_of").notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("security_classifications_security_scheme_uq").on(t.securityId, t.scheme),
    check("security_classifications_scheme", sql.raw(`scheme in (${CLASSIFICATION_SCHEMES.map((s) => `'${s}'`).join(", ")})`)),
    check(
      "security_classifications_sector",
      sql.raw(`scheme <> 'gics_sector' or value in (${SECTORS.map((s) => `'${s}'`).join(", ")})`),
    ),
    check("security_classifications_source_length", sql`char_length(btrim(source)) between 1 and 100`),
    pgPolicy("security_classifications_read", { for: "select", to: authenticatedRole, using: sql`true` }),
  ],
).enableRLS();
