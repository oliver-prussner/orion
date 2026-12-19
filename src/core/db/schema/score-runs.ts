import { sql } from "drizzle-orm";
import { char, check, date, index, integer, jsonb, numeric, pgEnum, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";
import { securities } from "./market";

// Score runs (D-041, ARCHITECTURE §13). Each run is one computed quality or
// opportunity score for one company as of one date, with the template version,
// the inputs it used and the result. Rows are a permanent record: a new run adds
// a row and the latest is current, so "what moved the score" compares two runs.

const own = (userId: unknown) => sql`${userId} = ${authUid}`;

export const scoreKindEnum = pgEnum("score_kind", ["quality", "opportunity"]);

export const scoreRuns = pgTable(
  "score_runs",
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
    templateVersion: integer("template_version").notNull(),
    /** Date the score describes; no input known after it was used. */
    asOf: date("as_of").notNull(),
    /** Total out of 100; null when the grade is D (insufficient evidence). */
    total: numeric("total", { precision: 5, scale: 1 }),
    rawTotal: numeric("raw_total", { precision: 5, scale: 1 }).notNull(),
    low: numeric("low", { precision: 5, scale: 1 }).notNull(),
    high: numeric("high", { precision: 5, scale: 1 }).notNull(),
    grade: char("grade", { length: 1 }).notNull(),
    /** Share of the 100 points backed by current evidence, 0 to 1. */
    coverage: numeric("coverage", { precision: 5, scale: 4 }).notNull(),
    strongest: text("strongest").notNull(),
    weakest: text("weakest").notNull(),
    /** Inputs by sub-factor key (StoredInput), with their evidence. */
    inputs: jsonb("inputs").notNull(),
    /** Pillars and sub-factors (StoredPillar[]). */
    pillars: jsonb("pillars").notNull(),
    missing: jsonb("missing").notNull(),
    /** Opportunity runs only: hard rules applied and the action (StoredVerdict). */
    verdict: jsonb("verdict"),
    /** Who or what started the run, e.g. "user" or "job:score-refresh". */
    trigger: text("trigger").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("score_runs_security_idx").on(t.userId, t.securityId, t.kind, t.createdAt),
    check("score_runs_grade", sql`grade in ('A', 'B', 'C', 'D')`),
    check("score_runs_total_null_when_d", sql`(grade = 'D') = (total is null)`),
    check("score_runs_range", sql`low <= raw_total and raw_total <= high and low >= 0 and high <= 100`),
    check("score_runs_coverage", sql`coverage between 0 and 1`),
    check("score_runs_verdict_kind", sql`(kind = 'opportunity') or (verdict is null)`),
    check("score_runs_template_version", sql`template_version >= 1`),
    pgPolicy("score_runs_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("score_runs_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
  ],
).enableRLS();
