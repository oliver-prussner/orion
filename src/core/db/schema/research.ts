import { sql } from "drizzle-orm";
import { check, date, index, integer, jsonb, numeric, pgEnum, pgPolicy, pgTable, smallint, text, timestamp, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { aiRuns } from "./ai";
import { id, timestamps } from "./columns";
import { users } from "./core";
import { claims } from "./evidence";
import { securities } from "./market";

// Research store (ARCHITECTURE §3-4, PRODUCT_SPEC §4, issues #41 and #42).
// One report per security per user; each import is a new version. A version
// starts as a draft and becomes immutable once ollie publishes it (D-016);
// database triggers refuse any change to a published version, its sections or
// its claim links. User-owned: row-level security limits a user to their rows.

const ownRows = (table: string, userId: unknown) => {
  const own = sql`${userId} = ${authUid}`;
  return [
    pgPolicy(`${table}_select_own`, { for: "select", to: authenticatedRole, using: own }),
    pgPolicy(`${table}_insert_own`, { for: "insert", to: authenticatedRole, withCheck: own }),
    pgPolicy(`${table}_update_own`, { for: "update", to: authenticatedRole, using: own, withCheck: own }),
    pgPolicy(`${table}_delete_own`, { for: "delete", to: authenticatedRole, using: own }),
  ];
};

export const researchReports = pgTable(
  "research_reports",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    ...timestamps(),
  },
  (t) => [uniqueIndex("research_reports_user_security_uq").on(t.userId, t.securityId), ...ownRows("research_reports", t.userId)],
).enableRLS();

export const researchVersionStatusEnum = pgEnum("research_version_status", ["draft", "published"]);

export const researchVersions = pgTable(
  "research_versions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    reportId: uuid("report_id")
      .notNull()
      .references(() => researchReports.id, { onDelete: "restrict" }),
    /** 1, 2, 3... per report, in import order. */
    versionNumber: integer("version_number").notNull(),
    status: researchVersionStatusEnum("status").notNull().default("draft"),
    /** Research file format version and template version it was written to. */
    formatVersion: integer("format_version").notNull(),
    templateVersion: integer("template_version").notNull(),
    /** Company-type playbook and version the research followed (issue #237); null for files made before playbooks. */
    playbookId: text("playbook_id"),
    playbookVersion: integer("playbook_version"),
    /** Date the research reflects. */
    asOf: date("as_of").notNull(),
    summary: text("summary").notNull(),
    /** The overall assessment: ratings per dimension and the conclusion. */
    assessment: jsonb("assessment").notNull(),
    /** Structured analyst fields (issue #248; AnalystFieldsSchema in core/research/analyst-fields), null for files without them. */
    analyst: jsonb("analyst"),
    /** e.g. "claude.ai, Claude Opus 5.5". */
    producedBy: text("produced_by").notNull(),
    /** The AI run (manual import or API) that produced it. */
    aiRunId: uuid("ai_run_id").references(() => aiRuns.id, { onDelete: "restrict" }),
    /** SHA-256 of the imported file, so the same file is not imported twice. */
    fileSha256: text("file_sha256").notNull(),
    /** What changed since the previous published version, and why. Required to publish a later version. */
    changeSummary: text("change_summary"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    /** When the published research should be looked at again. */
    reviewDueOn: date("review_due_on"),
    /** The published version this one refreshes (the latest published one when it was imported; issue #106). */
    refreshesVersionId: uuid("refreshes_version_id").references((): AnyPgColumn => researchVersions.id, { onDelete: "restrict" }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("research_versions_report_number_uq").on(t.reportId, t.versionNumber),
    uniqueIndex("research_versions_user_file_uq").on(t.userId, t.fileSha256),
    index("research_versions_user_status_idx").on(t.userId, t.status),
    check("research_versions_number_positive", sql`version_number > 0`),
    check("research_versions_playbook", sql`(playbook_id is null) = (playbook_version is null) and coalesce(playbook_version > 0, true)`),
    check("research_versions_sha256_format", sql`file_sha256 ~ '^[0-9a-f]{64}$'`),
    check("research_versions_published_at", sql`(status = 'published') = (published_at is not null)`),
    check("research_versions_change_summary", sql`change_summary is null or length(btrim(change_summary)) > 0`),
    ...ownRows("research_versions", t.userId),
  ],
).enableRLS();

export const researchSectionKeyEnum = pgEnum("research_section_key", [
  "business",
  "competitive_advantages",
  "management",
  "financials",
  "industry",
  "growth_and_risks",
  "why_this_could_fail",
  "assessment",
]);

export const researchSections = pgTable(
  "research_sections",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    versionId: uuid("version_id")
      .notNull()
      .references(() => researchVersions.id, { onDelete: "cascade" }),
    key: researchSectionKeyEnum("key").notNull(),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    /** Markdown with claim markers such as [C3]. */
    body: text("body").notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("research_sections_version_key_uq").on(t.versionId, t.key),
    ...ownRows("research_sections", t.userId),
  ],
).enableRLS();

/** Which claims a research section uses, under the marker its text cites them by (ARCHITECTURE §4). */
export const claimLinks = pgTable(
  "claim_links",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    claimId: uuid("claim_id")
      .notNull()
      .references(() => claims.id, { onDelete: "restrict" }),
    researchSectionId: uuid("research_section_id")
      .notNull()
      .references(() => researchSections.id, { onDelete: "cascade" }),
    /** The marker the section text uses, e.g. C3. */
    ref: text("ref").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("claim_links_section_ref_uq").on(t.researchSectionId, t.ref),
    index("claim_links_claim_idx").on(t.claimId),
    check("claim_links_ref_format", sql`ref ~ '^C[0-9]{1,4}$'`),
    ...ownRows("claim_links", t.userId),
  ],
).enableRLS();

// Theses, notes and investment decisions (issue #43, roadmap B8, PRODUCT_SPEC §13).
// All are per security, so a holding or watchlist item finds them by security id.
// Theses and decisions are a permanent record: rows are never changed or deleted
// (triggers). A new thesis is a new version. Notes are working notes and may be
// edited or deleted (audited).

export const theses = pgTable(
  "theses",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    /** 1, 2, 3... per security. The highest is the current thesis. */
    versionNumber: integer("version_number").notNull(),
    /** Why own (or not own) it, in ollie's words. */
    statement: text("statement").notNull(),
    /** What evidence would prove the thesis wrong. */
    wouldChangeMyMind: text("would_change_my_mind").notNull(),
    /** The research version the thesis rests on, if any. */
    researchVersionId: uuid("research_version_id").references(() => researchVersions.id, { onDelete: "restrict" }),
    /** Pillars with indicators and kill criteria (issue #191); shape in src/core/theses/structure.ts. Empty for older theses. */
    pillars: jsonb("pillars").notNull().default(sql`'[]'::jsonb`),
    /** When ollie would sell, written before buying. */
    sellConditions: text("sell_conditions"),
    /** ollie's conviction from 1 (low) to 5 (high), when given (issue #197: conviction raised without new evidence). */
    conviction: smallint("conviction"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("theses_conviction_range", sql`conviction is null or conviction between 1 and 5`),
    check("theses_pillars_array", sql`jsonb_typeof(pillars) = 'array' and jsonb_array_length(pillars) <= 6`),
    uniqueIndex("theses_user_security_version_uq").on(t.userId, t.securityId, t.versionNumber),
    check("theses_version_positive", sql`version_number > 0`),
    check("theses_text_not_blank", sql`length(btrim(statement)) > 0 and length(btrim(would_change_my_mind)) > 0`),
    ...ownRows("theses", t.userId),
  ],
).enableRLS();

export const researchNotes = pgTable(
  "research_notes",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    researchVersionId: uuid("research_version_id").references(() => researchVersions.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    ...timestamps(),
  },
  (t) => [
    index("research_notes_user_security_idx").on(t.userId, t.securityId),
    check("research_notes_body_not_blank", sql`length(btrim(body)) > 0`),
    ...ownRows("research_notes", t.userId),
  ],
).enableRLS();

export const decisionActionEnum = pgEnum("decision_action", ["buy", "sell", "hold", "watch", "pass"]);

export const investmentDecisions = pgTable(
  "investment_decisions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    action: decisionActionEnum("action").notNull(),
    /** The day the decision was made (Sydney). */
    decidedOn: date("decided_on").notNull(),
    reasons: text("reasons").notNull(),
    /** Published research and thesis the decision relied on. Valuation versions join when B9 lands. */
    researchVersionId: uuid("research_version_id").references(() => researchVersions.id, { onDelete: "restrict" }),
    thesisId: uuid("thesis_id").references(() => theses.id, { onDelete: "restrict" }),
    /** What Orion surfaced that changed or stopped this decision, if anything (proof-of-value scorecard, D-033). */
    changedByOrion: text("changed_by_orion"),
    /** Why a buy was recorded although the buy checks were not met (issue #252); null when the checks passed or for other actions. */
    gateOverrideReason: text("gate_override_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("investment_decisions_gate_override_length", sql`gate_override_reason is null or char_length(btrim(gate_override_reason)) between 10 and 1000`),
    check("investment_decisions_changed_by_orion_length", sql`changed_by_orion is null or char_length(btrim(changed_by_orion)) between 1 and 1000`),
    index("investment_decisions_user_security_idx").on(t.userId, t.securityId, t.decidedOn),
    check("investment_decisions_reasons_not_blank", sql`length(btrim(reasons)) > 0`),
    ...ownRows("investment_decisions", t.userId),
  ],
).enableRLS();

export const thesisCheckStatusEnum = pgEnum("thesis_check_status", ["pass", "fail", "unknown"]);

/**
 * Each evaluation of a thesis indicator (issue #191), kept over time: by the
 * daily job for metric indicators, by ollie for manual ones. Append-only.
 */
export const thesisChecks = pgTable(
  "thesis_checks",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    thesisId: uuid("thesis_id")
      .notNull()
      .references(() => theses.id, { onDelete: "cascade" }),
    /** The indicator's stable id (a UUID inside theses.pillars, kept across versions; D-045). */
    indicatorKey: text("indicator_key").notNull(),
    status: thesisCheckStatusEnum("status").notNull(),
    /** The metric value compared, in the metric's unit; null for manual checks or missing data. */
    value: numeric("value"),
    /** What the value describes: a fiscal period ("FY2025") or a price date. */
    period: text("period"),
    /** "statements", "prices" or "manual". */
    source: text("source").notNull(),
    note: text("note"),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("thesis_checks_thesis_key_idx").on(t.thesisId, t.indicatorKey, t.checkedAt),
    check("thesis_checks_source", sql`source in ('statements', 'prices', 'events', 'ledger', 'manual')`),
    check("thesis_checks_note_length", sql`note is null or char_length(note) <= 2000`),
    pgPolicy("thesis_checks_select_own", { for: "select", to: authenticatedRole, using: sql`${t.userId} = ${authUid}` }),
    pgPolicy("thesis_checks_insert_own", { for: "insert", to: authenticatedRole, withCheck: sql`${t.userId} = ${authUid}` }),
  ],
).enableRLS();
