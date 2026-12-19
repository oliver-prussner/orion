import { sql } from "drizzle-orm";
import { check, integer, numeric, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";

// Investment policy (Stage C decision quality, issue #189): ollie's goals and
// limits, as immutable versions. The highest version is the policy in force;
// decisions and the portfolio are checked against it.

export const investmentPolicyVersions = pgTable(
  "investment_policy_versions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** 1, 2, 3... per user. */
    versionNumber: integer("version_number").notNull(),
    /** What the money is for, in ollie's words. */
    goals: text("goals").notNull(),
    /** Investment horizon in years. */
    horizonYears: integer("horizon_years"),
    /** Limits as percentages of the portfolio (0-100]; null = no limit. */
    maxPositionPercent: numeric("max_position_percent"),
    maxSectorPercent: numeric("max_sector_percent"),
    maxSpeculativePercent: numeric("max_speculative_percent"),
    /** Yearly return a new idea must be expected to beat, percent. */
    requiredReturnPercent: numeric("required_return_percent"),
    /** How recent a published bear case must be before a buy, in days; null = Orion's default (issue #252). */
    bearCaseMaxAgeDays: integer("bear_case_max_age_days"),
    /** Fall since the last buy, percent, at which buying again without new information is flagged; null = Orion's default. */
    averagingDownFallPercent: numeric("averaging_down_fall_percent"),
    /** ollie's own marginal tax rate, percent, for after-tax decision scores (a calculation, not advice); null = tax not counted. */
    marginalTaxRatePercent: numeric("marginal_tax_rate_percent"),
    /** Any other rules, one per line. */
    otherRules: text("other_rules"),
    /** What changed and why. */
    changeSummary: text("change_summary").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("investment_policy_versions_user_number_uq").on(t.userId, t.versionNumber),
    check("investment_policy_versions_number_positive", sql`version_number > 0`),
    check("investment_policy_versions_goals", sql`length(btrim(goals)) > 0 and char_length(goals) <= 2000`),
    check("investment_policy_versions_summary", sql`length(btrim(change_summary)) > 0 and char_length(change_summary) <= 2000`),
    check("investment_policy_versions_other_rules", sql`other_rules is null or char_length(other_rules) <= 4000`),
    check("investment_policy_versions_bear_case_age", sql`bear_case_max_age_days is null or bear_case_max_age_days between 7 and 1095`),
    check("investment_policy_versions_averaging_down", sql`averaging_down_fall_percent is null or (averaging_down_fall_percent > 0 and averaging_down_fall_percent < 100)`),
    check("investment_policy_versions_tax_rate", sql`marginal_tax_rate_percent is null or (marginal_tax_rate_percent >= 0 and marginal_tax_rate_percent <= 60)`),
    check("investment_policy_versions_horizon", sql`horizon_years is null or horizon_years between 1 and 100`),
    check(
      "investment_policy_versions_limits",
      sql`coalesce(max_position_percent > 0 and max_position_percent <= 100, true)
        and coalesce(max_sector_percent > 0 and max_sector_percent <= 100, true)
        and coalesce(max_speculative_percent > 0 and max_speculative_percent <= 100, true)
        and coalesce(required_return_percent > -100 and required_return_percent <= 1000, true)`,
    ),
    pgPolicy("investment_policy_versions_select_own", { for: "select", to: authenticatedRole, using: sql`${t.userId} = ${authUid}` }),
    pgPolicy("investment_policy_versions_insert_own", { for: "insert", to: authenticatedRole, withCheck: sql`${t.userId} = ${authUid}` }),
  ],
).enableRLS();
