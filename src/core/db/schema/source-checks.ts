import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, pgEnum, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";
import { claims, sources } from "./evidence";

// Source checks and claim reviews (review finding I1, D-035). Imported claims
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
