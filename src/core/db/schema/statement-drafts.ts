import { sql } from "drizzle-orm";
import { check, index, jsonb, pgEnum, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id, timestamps } from "./columns";
import { users } from "./core";

// Statements saved through the Orion connector wait here until ollie confirms
// them on /research/statements (review finding T14, D-035). The connector
// promises drafts only, so it never replaces stored figures directly. The file
// is kept exactly as sent; it is checked again when ollie imports it.

export const statementDraftStatusEnum = pgEnum("statement_draft_status", ["pending", "imported", "discarded"]);

const own = (userId: unknown) => sql`${userId} = ${authUid}`;

export const statementDrafts = pgTable(
  "statement_drafts",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    exchange: text("exchange").notNull(),
    code: text("code").notNull(),
    companyName: text("company_name").notNull(),
    /** Fiscal periods in the file, e.g. ["FY2026", "FY2025"]. */
    periods: jsonb("periods").$type<string[]>().notNull(),
    /** The statements file as received. */
    body: text("body").notNull(),
    /** Who sent it, e.g. "Orion connector (client …)". */
    source: text("source").notNull(),
    status: statementDraftStatusEnum("status").notNull().default("pending"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    index("statement_drafts_user_status_idx").on(t.userId, t.status),
    check("statement_drafts_body_size", sql`octet_length(body) between 2 and 524288`),
    check("statement_drafts_text_lengths", sql`char_length(code) between 1 and 10 and char_length(company_name) between 1 and 200 and char_length(source) between 1 and 200`),
    check("statement_drafts_decided", sql`(status = 'pending') = (decided_at is null)`),
    pgPolicy("statement_drafts_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("statement_drafts_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("statement_drafts_update_own", { for: "update", to: authenticatedRole, using: own(t.userId), withCheck: own(t.userId) }),
  ],
).enableRLS();
