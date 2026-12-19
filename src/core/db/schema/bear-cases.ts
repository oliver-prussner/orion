import { sql } from "drizzle-orm";
import { check, date, index, integer, jsonb, pgEnum, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { aiRuns } from "./ai";
import { id, timestamps } from "./columns";
import { users } from "./core";
import { claims } from "./evidence";
import { securities } from "./market";

// Independent bear cases (PRODUCT_SPEC §17, issue #195). Written in a separate
// Claude session from the research that argues for an idea and imported as
// their own file. A bear case starts as a draft and is immutable once ollie
// publishes it; database triggers refuse changes to a published bear case and
// its claim links. A buy decision needs a recent published bear case.

const ownRows = (table: string, userId: unknown) => {
  const own = sql`${userId} = ${authUid}`;
  return [
    pgPolicy(`${table}_select_own`, { for: "select", to: authenticatedRole, using: own }),
    pgPolicy(`${table}_insert_own`, { for: "insert", to: authenticatedRole, withCheck: own }),
    pgPolicy(`${table}_update_own`, { for: "update", to: authenticatedRole, using: own, withCheck: own }),
    pgPolicy(`${table}_delete_own`, { for: "delete", to: authenticatedRole, using: own }),
  ];
};

export const bearCaseStatusEnum = pgEnum("bear_case_status", ["draft", "published"]);
export const bearCaseVerdictEnum = pgEnum("bear_case_verdict", ["strong", "moderate", "weak", "insufficient_evidence"]);

export const bearCases = pgTable(
  "bear_cases",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    /** 1, 2, 3... per security, in import order. */
    versionNumber: integer("version_number").notNull(),
    status: bearCaseStatusEnum("status").notNull().default("draft"),
    formatVersion: integer("format_version").notNull(),
    templateVersion: integer("template_version").notNull(),
    asOf: date("as_of").notNull(),
    summary: text("summary").notNull(),
    /** The arguments as imported: title, body, severity, what would prove it wrong (claims are in `claims`, linked below). */
    arguments: jsonb("arguments").notNull(),
    whyTheMarketMightBeRight: text("why_the_market_might_be_right").notNull(),
    verdict: bearCaseVerdictEnum("verdict").notNull(),
    producedBy: text("produced_by").notNull(),
    aiRunId: uuid("ai_run_id").references(() => aiRuns.id, { onDelete: "restrict" }),
    fileSha256: text("file_sha256").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("bear_cases_security_number_uq").on(t.userId, t.securityId, t.versionNumber),
    uniqueIndex("bear_cases_user_file_uq").on(t.userId, t.fileSha256),
    index("bear_cases_user_security_idx").on(t.userId, t.securityId, t.status),
    check("bear_cases_number_positive", sql`version_number > 0`),
    check("bear_cases_published_at", sql`(status = 'published') = (published_at is not null)`),
    ...ownRows("bear_cases", t.userId),
  ],
).enableRLS();

export const bearCaseClaimLinks = pgTable(
  "bear_case_claim_links",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    bearCaseId: uuid("bear_case_id")
      .notNull()
      .references(() => bearCases.id, { onDelete: "cascade" }),
    claimId: uuid("claim_id")
      .notNull()
      .references(() => claims.id, { onDelete: "restrict" }),
    /** Position of the argument in the file, from 0. */
    argumentIndex: integer("argument_index").notNull(),
    /** The marker the argument text uses, e.g. C3. */
    ref: text("ref").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("bear_case_claim_links_ref_uq").on(t.bearCaseId, t.ref),
    index("bear_case_claim_links_claim_idx").on(t.claimId),
    check("bear_case_claim_links_ref_format", sql`ref ~ '^C[0-9]{1,4}$'`),
    check("bear_case_claim_links_argument_index", sql`argument_index >= 0`),
    ...ownRows("bear_case_claim_links", t.userId),
  ],
).enableRLS();

// Bull, bear and judge rounds on a published bear case (issue #235). Imported
// from a separate Claude chat as a draft; immutable once published, like the
// bear case itself. The rounds are kept as imported (bodies, outcome, judge's
// reasoning, suggested kill criterion); their claims live in `claims`.
export const debateSideEnum = pgEnum("debate_side", ["bull", "bear"]);

export const bearCaseDebates = pgTable(
  "bear_case_debates",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    bearCaseId: uuid("bear_case_id")
      .notNull()
      .references(() => bearCases.id, { onDelete: "restrict" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    /** 1, 2, 3... per bear case, in import order. */
    versionNumber: integer("version_number").notNull(),
    status: bearCaseStatusEnum("status").notNull().default("draft"),
    formatVersion: integer("format_version").notNull(),
    templateVersion: integer("template_version").notNull(),
    asOf: date("as_of").notNull(),
    /** One entry per bear argument: argument number, bull rebuttal, bear reply, outcome, judge's reasoning, suggested kill criterion. */
    rounds: jsonb("rounds").notNull(),
    judgeSummary: text("judge_summary").notNull(),
    /** Rounds the judge left unanswered, kept for lists and checks. */
    unansweredCount: integer("unanswered_count").notNull(),
    partlyAnsweredCount: integer("partly_answered_count").notNull(),
    producedBy: text("produced_by").notNull(),
    aiRunId: uuid("ai_run_id").references(() => aiRuns.id, { onDelete: "restrict" }),
    fileSha256: text("file_sha256").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("bear_case_debates_number_uq").on(t.userId, t.bearCaseId, t.versionNumber),
    uniqueIndex("bear_case_debates_user_file_uq").on(t.userId, t.fileSha256),
    index("bear_case_debates_user_security_idx").on(t.userId, t.securityId, t.status),
    check("bear_case_debates_number_positive", sql`version_number > 0`),
    check("bear_case_debates_counts", sql`unanswered_count >= 0 and partly_answered_count >= 0`),
    check("bear_case_debates_published_at", sql`(status = 'published') = (published_at is not null)`),
    ...ownRows("bear_case_debates", t.userId),
  ],
).enableRLS();

export const bearCaseDebateClaimLinks = pgTable(
  "bear_case_debate_claim_links",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    debateId: uuid("debate_id")
      .notNull()
      .references(() => bearCaseDebates.id, { onDelete: "cascade" }),
    claimId: uuid("claim_id")
      .notNull()
      .references(() => claims.id, { onDelete: "restrict" }),
    /** Position of the round in the file, from 0. */
    roundIndex: integer("round_index").notNull(),
    side: debateSideEnum("side").notNull(),
    /** The marker the round text uses, e.g. C3. */
    ref: text("ref").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("bear_case_debate_claim_links_ref_uq").on(t.debateId, t.ref),
    index("bear_case_debate_claim_links_claim_idx").on(t.claimId),
    check("bear_case_debate_claim_links_ref_format", sql`ref ~ '^C[0-9]{1,4}$'`),
    check("bear_case_debate_claim_links_round_index", sql`round_index >= 0`),
    ...ownRows("bear_case_debate_claim_links", t.userId),
  ],
).enableRLS();
