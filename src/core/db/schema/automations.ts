import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgPolicy,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id, timestamps } from "./columns";
import { users } from "./core";
import { jobs } from "./jobs";
import { securities } from "./market";
import { accounts } from "./portfolio";
import { watchlists } from "./watchlists";

// Automations and alerts (ARCHITECTURE §4, PRODUCT_SPEC §11, issues #92-#96).
// An automation is a rule ollie sets up; each run is recorded with what it did
// and what it cost; alerts say why they fired and carry the figures and price
// rows used as evidence. Automations never trade or move money. User-owned with
// row-level security; runs and alerts are written by server code.

const ownRows = (table: string, userId: unknown) => {
  const own = sql`${userId} = ${authUid}`;
  return [
    pgPolicy(`${table}_select_own`, { for: "select", to: authenticatedRole, using: own }),
    pgPolicy(`${table}_insert_own`, { for: "insert", to: authenticatedRole, withCheck: own }),
    pgPolicy(`${table}_update_own`, { for: "update", to: authenticatedRole, using: own, withCheck: own }),
    pgPolicy(`${table}_delete_own`, { for: "delete", to: authenticatedRole, using: own }),
  ];
};

export const automationKindEnum = pgEnum("automation_kind", ["price_threshold", "price_move", "margin_of_safety", "portfolio_summary", "catalyst_reminder", "thesis_broken", "events", "bias_review", "risk_signals"]);
/** Which days a daily-cron automation runs on (Sydney dates). */
export const automationScheduleEnum = pgEnum("automation_schedule", ["daily", "weekdays", "weekly"]);
export const materialityEnum = pgEnum("materiality", ["info", "notable", "material"]);
export const automationTriggerEnum = pgEnum("automation_trigger", ["schedule", "manual"]);
export const automationRunStatusEnum = pgEnum("automation_run_status", ["running", "succeeded", "failed"]);

export const automations = pgTable(
  "automations",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: automationKindEnum("kind").notNull(),
    /** What the automation watches: one security, a watchlist, or an account (summary). */
    securityId: uuid("security_id").references(() => securities.id),
    watchlistId: uuid("watchlist_id").references(() => watchlists.id, { onDelete: "cascade" }),
    accountId: uuid("account_id").references(() => accounts.id, { onDelete: "cascade" }),
    /** Rule settings for the kind, validated with Zod in core/automations. Decimals as strings. */
    config: jsonb("config").notNull().default({}),
    schedule: automationScheduleEnum("schedule").notNull().default("daily"),
    /** ISO weekday 1 (Monday) to 7 for weekly schedules. */
    weekday: smallint("weekday"),
    /** Alerts below this level are recorded on the run but not raised. */
    minMateriality: materialityEnum("min_materiality").notNull().default("notable"),
    enabled: boolean("enabled").notNull().default(true),
    ...timestamps(),
  },
  (t) => [
    index("automations_user_idx").on(t.userId),
    check("automations_name_length", sql`char_length(btrim(name)) between 1 and 80`),
    check("automations_one_target", sql`num_nonnulls(security_id, watchlist_id, account_id) <= 1`),
    check("automations_weekday", sql`(schedule = 'weekly') = (weekday is not null) and (weekday is null or weekday between 1 and 7)`),
    ...ownRows("automations", t.userId),
  ],
).enableRLS();

/** One row per run: the run history, with what it did and what it cost. */
export const automationRuns = pgTable(
  "automation_runs",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    automationId: uuid("automation_id")
      .notNull()
      .references(() => automations.id, { onDelete: "cascade" }),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
    trigger: automationTriggerEnum("trigger").notNull(),
    /** Sydney date the run is for. */
    runDate: date("run_date").notNull(),
    status: automationRunStatusEnum("status").notNull().default("running"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** Per-target outcome ({ target: { status, reason, ... } }); the next run's edge-trigger reads it. */
    results: jsonb("results"),
    /** One-line plain-language summary of what the run did. */
    summary: text("summary"),
    error: text("error"),
    /** Money spent by the run (always 0 while D-018 applies; no AI calls). */
    costUsd: numeric("cost_usd").notNull().default("0"),
    alertsRaised: integer("alerts_raised").notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    index("automation_runs_automation_idx").on(t.automationId, t.startedAt),
    // A scheduled run happens at most once per automation per day.
    uniqueIndex("automation_runs_scheduled_uq").on(t.automationId, t.runDate).where(sql`${t.trigger} = 'schedule'`),
    check("automation_runs_cost", sql`cost_usd >= 0`),
    check("automation_runs_finished", sql`(status = 'running') = (finished_at is null)`),
    ...ownRows("automation_runs", t.userId),
  ],
).enableRLS();

/** ollie's verdict on an alert, which the proof-of-value scorecard counts (D-033). */
/**
 * How urgently an alert asks for ollie (D-041): act now (pushed, at most a few a
 * week), review today (daily digest), for the record (weekly briefing).
 */
export const alertLevelEnum = pgEnum("alert_level", ["act_now", "review_today", "for_record"]);

export const alertRatingEnum = pgEnum("alert_rating", ["worth_reading", "not_useful"]);

export const alerts = pgTable(
  "alerts",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    automationId: uuid("automation_id").references(() => automations.id, { onDelete: "set null" }),
    runId: uuid("run_id").references(() => automationRuns.id, { onDelete: "set null" }),
    securityId: uuid("security_id").references(() => securities.id),
    materiality: materialityEnum("materiality").notNull(),
    /** Alert level (D-041), set by `alertLevel` in core/automations when raised. */
    level: alertLevelEnum("level").notNull().default("review_today"),
    /** When it was pushed to ollie's devices; counts towards the weekly push cap. */
    pushedAt: timestamp("pushed_at", { withTimezone: true }),
    title: text("title").notNull(),
    /** Why it fired, in plain language with the figures. */
    reason: text("reason").notNull(),
    /** Exact figures used (decimal strings). */
    figures: jsonb("figures").notNull().default({}),
    /** Evidence: the stored price rows (date, close, currency, provider) and any valuation version used. */
    evidence: jsonb("evidence").notNull().default([]),
    /** Suppresses duplicates: one alert per automation, target and run date. */
    dedupeKey: text("dedupe_key").notNull(),
    readAt: timestamp("read_at", { withTimezone: true }),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
    /** Whether the alert was worth reading (D-033); null until rated. */
    rating: alertRatingEnum("rating"),
    ratedAt: timestamp("rated_at", { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    check("alerts_rating_dated", sql`(rating is null) = (rated_at is null)`),
    uniqueIndex("alerts_user_dedupe_uq").on(t.userId, t.dedupeKey),
    index("alerts_user_created_idx").on(t.userId, t.createdAt),
    index("alerts_user_pushed_idx").on(t.userId, t.pushedAt),
    check("alerts_title_length", sql`char_length(title) between 1 and 200`),
    ...ownRows("alerts", t.userId),
  ],
).enableRLS();

/**
 * Browsers and phones that asked for push notifications of alerts (C4, issue
 * #96, D-027). The endpoint and keys come from the browser's Push API; only
 * alerts at or above `min_materiality` are pushed.
 */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    /** ollie's label for the device, e.g. "Pixel phone". */
    label: text("label").notNull(),
    minMateriality: materialityEnum("min_materiality").notNull().default("material"),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    failureCount: integer("failure_count").notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("push_subscriptions_endpoint_uq").on(t.endpoint),
    index("push_subscriptions_user_idx").on(t.userId),
    check("push_subscriptions_endpoint_https", sql`endpoint like 'https://%' and char_length(endpoint) <= 1000`),
    check("push_subscriptions_label_length", sql`char_length(btrim(label)) between 1 and 60`),
    ...ownRows("push_subscriptions", t.userId),
  ],
).enableRLS();
