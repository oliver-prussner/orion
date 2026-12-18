import { sql } from "drizzle-orm";
import { check, date, index, jsonb, numeric, pgEnum, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { currencyCheck, currencyCode, id } from "./columns";
import { users } from "./core";
import { securities } from "./market";

// Observed outcomes (roadmap C5, issue #97, PRODUCT_SPEC §12): what a company
// actually reported for a forecast metric, stored apart from forecasts so old
// research is never edited to look better. Rows are immutable (database
// triggers refuse update and delete); a correction or restatement is a new row
// that supersedes the old one, with a reason. User-owned with row-level security.

export const outcomeSourceEnum = pgEnum("outcome_source", ["statement", "manual"]);

export const outcomes = pgTable(
  "outcomes",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    /** The company's own label, e.g. "FY2027"; matches valuation_forecasts.fiscal_period. */
    fiscalPeriod: text("fiscal_period").notNull(),
    periodEnd: date("period_end").notNull(),
    /** revenue, ebit or free_cash_flow (core/finance OUTCOME_METRICS). */
    metric: text("metric").notNull(),
    /** Whole units of `currency`. */
    value: numeric("value").notNull(),
    currency: currencyCode("currency").notNull(),
    sourceKind: outcomeSourceEnum("source_kind").notNull(),
    /** Statement: provider, retrieval time, report ids and the lines used. Manual: description and optional URL. */
    source: jsonb("source").notNull(),
    /** The outcome this row corrects, if any. */
    supersedesId: uuid("supersedes_id").references((): AnyPgColumn => outcomes.id),
    correctionReason: text("correction_reason"),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One first record per period and metric; later figures arrive as corrections.
    uniqueIndex("outcomes_first_uq").on(t.userId, t.securityId, t.periodEnd, t.metric).where(sql`supersedes_id is null`),
    // A row is corrected at most once, so the current figure is the end of one chain.
    uniqueIndex("outcomes_supersedes_uq").on(t.supersedesId),
    index("outcomes_user_security_idx").on(t.userId, t.securityId, t.periodEnd),
    check("outcomes_metric", sql`metric in ('revenue', 'ebit', 'free_cash_flow')`),
    check("outcomes_currency_format", currencyCheck("currency")),
    check("outcomes_fiscal_period_present", sql`length(btrim(fiscal_period)) > 0`),
    check("outcomes_correction_reason", sql`(supersedes_id is null) = (correction_reason is null) and (correction_reason is null or length(btrim(correction_reason)) > 0)`),
    pgPolicy("outcomes_select_own", { for: "select", to: authenticatedRole, using: sql`${t.userId} = ${authUid}` }),
    pgPolicy("outcomes_insert_own", { for: "insert", to: authenticatedRole, withCheck: sql`${t.userId} = ${authUid}` }),
  ],
).enableRLS();
