import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, index, integer, pgEnum, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";
import { claims, sources } from "./evidence";

// Source checks and claim reviews (review finding I1, D-038). Imported claims
// start "unverified"; these two append-only tables record what Orion found
// when it fetched each cited source, and what ollie decided about each claim.
// The latest row is the current state; older rows are the history.

const own = (userId: unknown) => sql`${userId} = ${authUid}`;
const appendOnly = (table: string, userId: unknown) => [
  pgPolicy(`${table}_select_own`, { for: "select", to: authenticatedRole, using: own(userId) }),
  pgPolicy(`${table}_insert_own`, { for: "insert", to: authenticatedRole, withCheck: own(userId) }),
];

export const sourceCheckOutcomeEnum = pgEnum("source_check_outcome", ["reachable", "not_found", "unreachable", "refused", "wrong_type"]);

export const sourceChecks = pgTable(
  "source_checks",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "cascade" }),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
    outcome: sourceCheckOutcomeEnum("outcome").notNull(),
    httpStatus: integer("http_status"),
    finalUrl: text("final_url"),
    contentType: text("content_type"),
    bytesRead: bigint("bytes_read", { mode: "number" }).notNull().default(0),
    /** SHA-256 of the bytes read (the first 5 MB when truncated), to spot a changed document later. */
    sha256: text("sha256"),
    truncated: boolean("truncated").notNull().default(false),
    note: text("note").notNull(),
    /** Claims citing this source whose excerpt was found in the fetched page (web pages only). */
    excerptsFound: integer("excerpts_found").notNull().default(0),
    excerptsChecked: integer("excerpts_checked").notNull().default(0),
  },
  (t) => [
    index("source_checks_source_idx").on(t.sourceId, t.checkedAt),
    check("source_checks_sha256_format", sql`sha256 is null or sha256 ~ '^[0-9a-f]{64}$'`),
    check("source_checks_note_length", sql`char_length(note) between 1 and 500`),
    check("source_checks_excerpts", sql`excerpts_found between 0 and excerpts_checked`),
    ...appendOnly("source_checks", t.userId),
  ],
).enableRLS();

export const claimVerdictEnum = pgEnum("claim_verdict", ["checked", "outdated", "conflicting"]);

export const claimReviews = pgTable(
  "claim_reviews",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    claimId: uuid("claim_id")
      .notNull()
      .references(() => claims.id, { onDelete: "cascade" }),
    verdict: claimVerdictEnum("verdict").notNull(),
    note: text("note"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("claim_reviews_claim_idx").on(t.claimId, t.reviewedAt),
    check("claim_reviews_note_length", sql`note is null or char_length(btrim(note)) between 1 and 1000`),
    ...appendOnly("claim_reviews", t.userId),
  ],
).enableRLS();

/**
 * Claim checks by Claude through the connector (issue #238, D-044): a model
 * read the cited source and says whether it supports the claim. Drafts only:
 * each waits for ollie to accept (which records a claim review) or dismiss it.
 */
export const claimCheckVerdictEnum = pgEnum("claim_check_verdict", ["supported", "contradicted", "not_found"]);
export const claimCheckStatusEnum = pgEnum("claim_check_status", ["pending", "accepted", "dismissed"]);

export const claimChecks = pgTable(
  "claim_checks",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    claimId: uuid("claim_id")
      .notNull()
      .references(() => claims.id, { onDelete: "cascade" }),
    verdict: claimCheckVerdictEnum("verdict").notNull(),
    /** The passage of the source the verdict rests on, quoted as read. */
    excerpt: text("excerpt"),
    /** The date the checker read the source. */
    sourceReadOn: date("source_read_on").notNull(),
    note: text("note"),
    /** Who checked, e.g. "Claude via the Orion connector". */
    checkedBy: text("checked_by").notNull(),
    status: claimCheckStatusEnum("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    index("claim_checks_claim_idx").on(t.claimId, t.createdAt),
    check("claim_checks_excerpt", sql`(verdict = 'not_found') or char_length(btrim(coalesce(excerpt, ''))) between 1 and 2000`),
    check("claim_checks_excerpt_length", sql`excerpt is null or char_length(excerpt) <= 2000`),
    check("claim_checks_note_length", sql`note is null or char_length(btrim(note)) between 1 and 1000`),
    check("claim_checks_checked_by", sql`char_length(checked_by) between 1 and 200`),
    check("claim_checks_decided", sql`(status = 'pending') = (decided_at is null)`),
    pgPolicy("claim_checks_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("claim_checks_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("claim_checks_update_own", { for: "update", to: authenticatedRole, using: own(t.userId), withCheck: own(t.userId) }),
  ],
).enableRLS();

/**
 * Whether a forward-looking claim came true (spec §18, source track record):
 * company guidance, analyst consensus, outside opinions and speculation, once
 * their time has come. ollie records the outcome with the evidence; the
 * latest row counts. Append-only. Feeds each publisher's track record.
 */
export const claimOutcomeEnum = pgEnum("claim_outcome", ["right", "partly", "wrong"]);

export const claimOutcomes = pgTable(
  "claim_outcomes",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    claimId: uuid("claim_id")
      .notNull()
      .references(() => claims.id, { onDelete: "cascade" }),
    outcome: claimOutcomeEnum("outcome").notNull(),
    resolvedOn: date("resolved_on").notNull(),
    /** What showed it, e.g. "FY2026 annual report, page 12". */
    evidence: text("evidence").notNull(),
    note: text("note"),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("claim_outcomes_claim_idx").on(t.claimId, t.recordedAt),
    check("claim_outcomes_evidence_length", sql`char_length(btrim(evidence)) between 1 and 300`),
    check("claim_outcomes_note_length", sql`note is null or char_length(btrim(note)) between 1 and 1000`),
    ...appendOnly("claim_outcomes", t.userId),
  ],
).enableRLS();
