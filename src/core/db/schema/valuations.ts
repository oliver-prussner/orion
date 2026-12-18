import { sql } from "drizzle-orm";
import { check, date, index, integer, jsonb, numeric, pgEnum, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { currencyCheck, currencyCode, id } from "./columns";
import { users } from "./core";
import { securities } from "./market";

// Valuation store (ARCHITECTURE §4, PRODUCT_SPEC §5, issue #45). Each saved
// valuation is a version with its full input snapshot and outputs; versions and
// their forecasts are immutable (database triggers refuse update and delete).
// A correction is a new version. User-owned with row-level security.

const ownRowsInsertRead = (table: string, userId: unknown) => {
  const own = sql`${userId} = ${authUid}`;
  return [
    pgPolicy(`${table}_select_own`, { for: "select", to: authenticatedRole, using: own }),
    pgPolicy(`${table}_insert_own`, { for: "insert", to: authenticatedRole, withCheck: own }),
  ];
};

export const valuationMethodEnum = pgEnum("valuation_method", ["dcf"]);
export const valuationScenarioEnum = pgEnum("valuation_scenario", ["bear", "base", "bull"]);

export const valuationVersions = pgTable(
  "valuation_versions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    /** 1, 2, 3... per user and security. */
    versionNumber: integer("version_number").notNull(),
    method: valuationMethodEnum("method").notNull(),
    /** Date the valuation reflects. */
    asOf: date("as_of").notNull(),
    currency: currencyCode("currency").notNull(),
    /** Base-case value per share and the bear-bull range, copied from outputs for fast lists. */
    baseValuePerShare: numeric("base_value_per_share").notNull(),
    lowValuePerShare: numeric("low_value_per_share").notNull(),
    highValuePerShare: numeric("high_value_per_share").notNull(),
    weightedValuePerShare: numeric("weighted_value_per_share"),
    /** core/valuation ValuationInputs, exactly as valued. */
    inputs: jsonb("inputs").notNull(),
    /** core/valuation ValuationOutputs from the finance library. */
    outputs: jsonb("outputs").notNull(),
    /** What data the inputs were drawn from (statements, price, provider, retrieval time). */
    dataSnapshot: jsonb("data_snapshot").notNull(),
    /** ollie's notes: reasons, limitations and uncertainties. */
    notes: text("notes"),
    /** What changed from the previous version, required from version 2. */
    changeSummary: text("change_summary"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("valuation_versions_user_security_number_uq").on(t.userId, t.securityId, t.versionNumber),
    index("valuation_versions_user_created_idx").on(t.userId, t.createdAt),
    check("valuation_versions_number_positive", sql`version_number > 0`),
    check("valuation_versions_currency_format", currencyCheck("currency")),
    check("valuation_versions_range", sql`low_value_per_share <= high_value_per_share`),
    check("valuation_versions_notes_length", sql`notes is null or char_length(notes) <= 5000`),
    check("valuation_versions_change_summary", sql`version_number = 1 or (change_summary is not null and length(btrim(change_summary)) > 0)`),
    ...ownRowsInsertRead("valuation_versions", t.userId),
  ],
).enableRLS();

/** Yearly forecasts made by a valuation version, for comparison with reported results later (Stage C). */
export const valuationForecasts = pgTable(
  "valuation_forecasts",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    versionId: uuid("version_id")
      .notNull()
      .references(() => valuationVersions.id, { onDelete: "cascade" }),
    scenario: valuationScenarioEnum("scenario").notNull(),
    /** 1 for the first forecast year. */
    year: integer("year").notNull(),
    fiscalPeriod: text("fiscal_period").notNull(),
    /** revenue, ebit or free_cash_flow. */
    metric: text("metric").notNull(),
    /** Whole units of the version's currency. */
    value: numeric("value").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("valuation_forecasts_uq").on(t.versionId, t.scenario, t.year, t.metric),
    check("valuation_forecasts_metric", sql`metric in ('revenue', 'ebit', 'free_cash_flow')`),
    ...ownRowsInsertRead("valuation_forecasts", t.userId),
  ],
).enableRLS();

/**
 * Comparable-company valuation versions (roadmap C2, issue #91). Kept apart from
 * DCF versions because their inputs differ; shown beside the DCF. Each version
 * stores the peers (with reasons), their figures and prices, and the multiples
 * used, so it can be reproduced after the peer set changes. Immutable.
 */
export const comparablesVersions = pgTable(
  "comparables_versions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    versionNumber: integer("version_number").notNull(),
    asOf: date("as_of").notNull(),
    currency: currencyCode("currency").notNull(),
    /** Range across usable multiples: lowest lower-quartile value, median of the medians, highest upper-quartile value. */
    lowValuePerShare: numeric("low_value_per_share").notNull(),
    midValuePerShare: numeric("mid_value_per_share").notNull(),
    highValuePerShare: numeric("high_value_per_share").notNull(),
    multiplesUsed: integer("multiples_used").notNull(),
    /** core/valuation ComparablesInputs, exactly as valued. */
    inputs: jsonb("inputs").notNull(),
    /** The finance library's ComparablesResult as JSON. */
    outputs: jsonb("outputs").notNull(),
    notes: text("notes"),
    changeSummary: text("change_summary"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("comparables_versions_user_security_number_uq").on(t.userId, t.securityId, t.versionNumber),
    check("comparables_versions_number_positive", sql`version_number > 0`),
    check("comparables_versions_currency_format", currencyCheck("currency")),
    check("comparables_versions_range", sql`low_value_per_share <= mid_value_per_share and mid_value_per_share <= high_value_per_share`),
    check("comparables_versions_multiples_used", sql`multiples_used between 1 and 6`),
    check("comparables_versions_notes_length", sql`notes is null or char_length(notes) <= 5000`),
    check("comparables_versions_change_summary", sql`version_number = 1 or (change_summary is not null and length(btrim(change_summary)) > 0)`),
    ...ownRowsInsertRead("comparables_versions", t.userId),
  ],
).enableRLS();

export const outcomeSourceEnum = pgEnum("outcome_source", ["statements", "manual"]);

/**
 * Observed results (roadmap C5, issue #97), kept apart from forecasts so that
 * neither is ever edited to fit the other. One row per observation; rows are
 * immutable, and a correction is a newer row for the same period and metric
 * (the newest row is the current value). Metrics match `valuation_forecasts`.
 */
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
    /** The company's label for the period, matching forecast labels, e.g. "FY2026". */
    fiscalPeriod: text("fiscal_period").notNull(),
    periodEnd: date("period_end").notNull(),
    /** revenue, ebit or free_cash_flow. */
    metric: text("metric").notNull(),
    /** Whole units of `currency`. */
    value: numeric("value").notNull(),
    currency: currencyCode("currency").notNull(),
    source: outcomeSourceEnum("source").notNull(),
    /** Where the figure came from, e.g. "sec_edgar, retrieved 2026-12-18" or ollie's note on a manual entry. */
    sourceDetail: text("source_detail").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("outcomes_user_security_period_idx").on(t.userId, t.securityId, t.fiscalPeriod, t.metric, t.recordedAt),
    check("outcomes_metric", sql`metric in ('revenue', 'ebit', 'free_cash_flow')`),
    check("outcomes_currency_format", currencyCheck("currency")),
    check("outcomes_fiscal_period_length", sql`char_length(btrim(fiscal_period)) between 1 and 20`),
    check("outcomes_source_detail_length", sql`char_length(btrim(source_detail)) between 1 and 300`),
    ...ownRowsInsertRead("outcomes", t.userId),
  ],
).enableRLS();
