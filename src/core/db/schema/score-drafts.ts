import { sql } from "drizzle-orm";
import { check, index, jsonb, pgEnum, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";
import { securities } from "./market";
import { scoreKindEnum, scoreRuns } from "./score-runs";

// Score judgements proposed through the Orion connector (D-035 drafts only,
// D-041 scores). A draft is never a score run: ollie opens it in the score form,
// changes what they want and saves the score as their own, or discards it.
// Judgements and metrics are kept exactly as checked when the draft was saved.

export const scoreDraftStatusEnum = pgEnum("score_draft_status", ["pending", "used", "discarded"]);

const own = (userId: unknown) => sql`${userId} = ${authUid}`;

export const scoreDrafts = pgTable(
  "score_drafts",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    kind: scoreKindEnum("kind").notNull(),
    templateId: text("template_id").notNull(),
    /** Rubric judgements by sub-factor key: { score, reason } (core/research/score-templates). */
    judgements: jsonb("judgements").notNull(),
    /** Metric values by sub-factor key: { value, source, category }. */
    metrics: jsonb("metrics").notNull(),
    /** Factors looked for without a source to cite, by sub-factor key: { reason, on } (D-141). */
    notFound: jsonb("not_found").notNull().default({}),
    /** Why, in the proposer's words. */
    notes: text("notes"),
    /** Who proposed it, e.g. "Claude via the Orion connector". */
    source: text("source").notNull(),
    status: scoreDraftStatusEnum("status").notNull().default("pending"),
    /** The score run ollie saved from this draft. */
    usedRunId: uuid("used_run_id").references(() => scoreRuns.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    index("score_drafts_user_security_status_idx").on(t.userId, t.securityId, t.status),
    check("score_drafts_notes_length", sql`notes is null or char_length(notes) <= 5000`),
    check("score_drafts_source_length", sql`char_length(source) between 1 and 200`),
    check("score_drafts_decided", sql`(status = 'pending') = (decided_at is null)`),
    check("score_drafts_used_run", sql`(status = 'used') = (used_run_id is not null)`),
    pgPolicy("score_drafts_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("score_drafts_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("score_drafts_update_own", { for: "update", to: authenticatedRole, using: own(t.userId), withCheck: own(t.userId) }),
  ],
).enableRLS();
