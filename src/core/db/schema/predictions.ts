import { sql } from "drizzle-orm";
import { check, date, index, integer, jsonb, numeric, pgEnum, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";
import { securities } from "./market";
import { valuationVersions } from "./valuations";

// Predictions ledger (ARCHITECTURE §12 item 4, PRODUCT_SPEC §17, issue #196):
// every forward-looking statement Orion records, with the date it was made,
// what was known then, when and how it resolves, and its scored resolution.
// Both tables are immutable (database triggers refuse update and delete,
// except when the owning user is deleted). User-owned with row-level security.

/**
 * scenario_probabilities: which of bear, base and bull the reported results
 * came closest to (method 2; method 1 rows resolved on price).
 * price_convergence: which scenario value the price came closest to.
 * expected_return: the probability-weighted yearly return over the horizon.
 */
export const predictionKindEnum = pgEnum("prediction_kind", ["scenario_probabilities", "expected_return", "price_convergence"]);

export const predictions = pgTable(
  "predictions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    kind: predictionKindEnum("kind").notNull(),
    /** The valuation version the prediction comes from. */
    valuationVersionId: uuid("valuation_version_id")
      .notNull()
      .references(() => valuationVersions.id, { onDelete: "cascade" }),
    horizonYears: integer("horizon_years").notNull(),
    /** The price date the prediction starts from (the version's price date, else its as-of date). */
    madeOn: date("made_on").notNull(),
    /** When the prediction was first recorded anywhere (the version's creation time): nothing later may inform it. */
    knownAt: timestamp("known_at", { withTimezone: true }).notNull(),
    resolvesOn: date("resolves_on").notNull(),
    /** Plain-English statement, e.g. "Expected yearly return over 3 years: 12.0%". */
    statement: text("statement").notNull(),
    /** The figures predicted: price, currency, probabilities and values, or the expected return. */
    prediction: jsonb("prediction").notNull(),
    /** How it resolves, in words and as a rule id, so a later reader can redo it. */
    resolutionRule: jsonb("resolution_rule").notNull(),
    /** Risk tier given on the version (quality, value, growth, speculative), for scoring by tier. */
    riskTier: text("risk_tier"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("predictions_source_uq").on(t.valuationVersionId, t.kind, t.horizonYears),
    index("predictions_user_security_idx").on(t.userId, t.securityId),
    index("predictions_user_resolves_idx").on(t.userId, t.resolvesOn),
    check("predictions_horizon", sql`horizon_years between 1 and 30`),
    check("predictions_resolves_after", sql`resolves_on > made_on`),
    check("predictions_statement_present", sql`length(btrim(statement)) > 0`),
    check("predictions_risk_tier", sql`risk_tier is null or risk_tier in ('quality', 'value', 'growth', 'speculative')`),
    pgPolicy("predictions_select_own", { for: "select", to: authenticatedRole, using: sql`${t.userId} = ${authUid}` }),
    pgPolicy("predictions_insert_own", { for: "insert", to: authenticatedRole, withCheck: sql`${t.userId} = ${authUid}` }),
  ],
).enableRLS();

export const predictionResolutions = pgTable(
  "prediction_resolutions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    predictionId: uuid("prediction_id")
      .notNull()
      .references(() => predictions.id, { onDelete: "cascade" }),
    /** The price date used. */
    resolvedOn: date("resolved_on").notNull(),
    /** What happened: price, splits, dividends, realised value and return, the scenario that came closest. */
    outcome: jsonb("outcome").notNull(),
    /** Brier score (probability predictions), 0 best to 2 worst. */
    brierScore: numeric("brier_score"),
    /** Realised minus predicted (yearly return predictions), as a fraction. */
    error: numeric("error"),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("prediction_resolutions_prediction_uq").on(t.predictionId),
    index("prediction_resolutions_user_idx").on(t.userId),
    check("prediction_resolutions_score", sql`(brier_score is null) <> (error is null)`),
    check("prediction_resolutions_brier_range", sql`brier_score is null or (brier_score >= 0 and brier_score <= 2)`),
    pgPolicy("prediction_resolutions_select_own", { for: "select", to: authenticatedRole, using: sql`${t.userId} = ${authUid}` }),
    pgPolicy("prediction_resolutions_insert_own", { for: "insert", to: authenticatedRole, withCheck: sql`${t.userId} = ${authUid}` }),
  ],
).enableRLS();
