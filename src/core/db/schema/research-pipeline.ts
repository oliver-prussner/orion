import { sql } from "drizzle-orm";
import { bigint, check, date, index, integer, jsonb, numeric, pgEnum, pgPolicy, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";

// The research pipeline (D-182). `research_leads` is the one record of how far
// each company got and why: a row for every stage finished, never changed. Kept
// by listing, like first looks, which hold the rough values (D-155).
// `research_runs` is one row for each Claude session that worked on it. Only
// its cost is written later, once, because a session cannot see its own total.

export const researchStageEnum = pgEnum("research_stage", ["discovery", "screen", "assessment", "deep"]);
export const researchOutcomeEnum = pgEnum("research_outcome", ["advance", "park", "reject"]);
export const researchRunKindEnum = pgEnum("research_run_kind", ["daily", "deep", "bear_case", "weekly_review"]);

const own = (userId: unknown) => sql`${userId} = ${authUid}`;
const owner = () =>
  uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });

export const researchLeads = pgTable(
  "research_leads",
  {
    id: id(),
    userId: owner(),
    exchangeCode: text("exchange_code").notNull(),
    ticker: text("ticker").notNull(),
    companyName: text("company_name").notNull(),
    stage: researchStageEnum("stage").notNull(),
    outcome: researchOutcomeEnum("outcome").notNull(),
    recordedOn: date("recorded_on").notNull(),
    /** Where the name came from, so sources can be compared. */
    source: text("source").notNull(),
    whatHappened: text("what_happened").notNull(),
    eventOn: date("event_on"),
    evidenceUrl: text("evidence_url"),
    /** The seven 0 to 5 judgements behind the priority. Null at discovery. */
    scores: jsonb("scores").$type<Record<string, number>>(),
    /** 0 to 100: the order to read in, never a reason to buy. */
    priority: smallint("priority"),
    actBy: date("act_by"),
    reason: text("reason").notNull(),
    /** What could go wrong, and what would prove the case wrong. */
    risk: text("risk"),
    reopenWhen: text("reopen_when"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("research_leads_user_listing_idx").on(t.userId, t.exchangeCode, t.ticker, t.createdAt),
    check("research_leads_priority", sql`(priority is null) = (scores is null) and (priority is null or priority between 0 and 100)`),
    check("research_leads_reason_length", sql`char_length(btrim(reason)) between 1 and 1000`),
    pgPolicy("research_leads_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("research_leads_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
  ],
).enableRLS();

export const researchRuns = pgTable(
  "research_runs",
  {
    id: id(),
    userId: owner(),
    kind: researchRunKindEnum("kind").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }).notNull(),
    /** The Claude session, so a later run can look up what it used. */
    sessionId: text("session_id"),
    summary: text("summary").notNull(),
    /** Names met again that had already been dealt with. */
    repeats: integer("repeats").notNull().default(0),
    /** Size of the conversation when each stage ended, to share the cost between stages. */
    stageTokens: jsonb("stage_tokens").$type<Record<string, number>>(),
    bestSource: text("best_source"),
    wasted: text("wasted"),
    missed: text("missed"),
    lesson: text("lesson"),
    change: text("change"),
    /** Filled in by a later run, once. */
    tokens: bigint("tokens", { mode: "number" }),
    costUsd: numeric("cost_usd"),
  },
  (t) => [
    index("research_runs_user_started_idx").on(t.userId, t.startedAt),
    check("research_runs_times", sql`finished_at >= started_at`),
    check("research_runs_usage", sql`(tokens is null) = (cost_usd is null) and (tokens is null or (tokens >= 0 and cost_usd >= 0)) and repeats >= 0`),
    pgPolicy("research_runs_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("research_runs_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("research_runs_update_own", { for: "update", to: authenticatedRole, using: own(t.userId), withCheck: own(t.userId) }),
  ],
).enableRLS();
