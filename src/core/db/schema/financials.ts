import { sql } from "drizzle-orm";
import { type AnyPgColumn, check, date, index, integer, numeric, pgEnum, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole } from "drizzle-orm/supabase";
import { currencyCheck, currencyCode, id, timestamps } from "./columns";
import { licenceEnum, securities } from "./market";

// Financial statements as reported (ARCHITECTURE §4, roadmap B6, issue #38).
// Reference data shared by all users: signed-in users read it; only server jobs
// write it. The provider's raw response stays in provider_responses (found by
// provider and retrieved_at).
//
// Point-in-time (ARCHITECTURE §12.7, review T5): a restated period is a new
// report row that `supersedes_id` the one before, with its own lines; the old
// row only gets `superseded_at`. Readers take the row with no `superseded_at`,
// or, as of a past moment, the row known then and not yet superseded.

const readForSignedIn = (name: string) => pgPolicy(name, { for: "select", to: authenticatedRole, using: sql`true` });

export const statementTypeEnum = pgEnum("statement_type", ["income", "balance_sheet", "cash_flow"]);
/** Length of the reporting period; comparisons align periods on this and the period end. */
export const periodLengthEnum = pgEnum("period_length", ["annual", "half_year", "quarter"]);
export const accountingStandardEnum = pgEnum("accounting_standard", ["us_gaap", "ifrs", "other", "unknown"]);

export const financialReports = pgTable(
  "financial_reports",
  {
    id: id(),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id, { onDelete: "cascade" }),
    statementType: statementTypeEnum("statement_type").notNull(),
    /** The company's own label, e.g. "FY2026". */
    fiscalPeriod: text("fiscal_period").notNull(),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    periodLength: periodLengthEnum("period_length").notNull(),
    accountingStandard: accountingStandardEnum("accounting_standard").notNull(),
    currency: currencyCode("currency").notNull(),
    /** Multiplier for every line value, e.g. 1000000 when figures are in millions. */
    unit: numeric("unit").notNull(),
    provider: text("provider").notNull(),
    licence: licenceEnum("licence").notNull(),
    /** When the figures were last confirmed by the provider (a re-fetch with the same figures moves only this). */
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull(),
    /** When Orion first held these figures. Never changes. */
    knownAt: timestamp("known_at", { withTimezone: true }).notNull().defaultNow(),
    /** The earlier version of the same period that this restatement replaces. */
    supersedesId: uuid("supersedes_id").references((): AnyPgColumn => financialReports.id),
    /** When a restatement replaced these figures; null while current. */
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("financial_reports_period_uq")
      .on(t.securityId, t.statementType, t.periodLength, t.periodEnd, t.provider)
      .where(sql`superseded_at is null`),
    uniqueIndex("financial_reports_supersedes_uq").on(t.supersedesId),
    check("financial_reports_superseded_after_known", sql`superseded_at is null or superseded_at >= known_at`),
    index("financial_reports_security_idx").on(t.securityId, t.periodEnd),
    check("financial_reports_currency_format", currencyCheck("currency")),
    check("financial_reports_period_order", sql`period_start <= period_end`),
    check("financial_reports_unit_positive", sql`unit > 0`),
    readForSignedIn("financial_reports_read"),
  ],
);

export const financialLineItems = pgTable(
  "financial_line_items",
  {
    id: id(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => financialReports.id, { onDelete: "cascade" }),
    /** Orion's standard line code (see core/finance statement-lines), or null for a line kept only as reported. */
    code: text("code"),
    /** Label as reported by the company or provider. */
    label: text("label").notNull(),
    /** In the report's currency, multiplied by its unit. */
    value: numeric("value").notNull(),
    /** Order on the statement. */
    position: integer("position").notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("financial_line_items_code_uq").on(t.reportId, t.code).where(sql`code is not null`),
    index("financial_line_items_report_idx").on(t.reportId, t.position),
    check("financial_line_items_label_present", sql`length(trim(label)) > 0`),
    readForSignedIn("financial_line_items_read"),
  ],
);
