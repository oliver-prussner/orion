import { sql } from "drizzle-orm";
import { check, integer, jsonb, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";
import { signalOutlooks } from "./signal-outlooks";

// Post-mortems (D-055): why a measured signal turned out as it did, written by
// ollie's Claude through the connector. The result it explains is worked out
// by Orion and kept as it stood. A review never changes an estimate; ollie can
// reject one, and rejected reviews no longer count towards a lesson.
export const signalReviews = pgTable(
  "signal_reviews",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    outlookId: uuid("outlook_id")
      .notNull()
      .references(() => signalOutlooks.id, { onDelete: "cascade" }),
    /** Which mark it explains: 1, 3, 6 or 12 months after the estimate. */
    months: integer("months").notNull(),
    /** Orion's result when the review was written: { excess, right, inHalfRange, due }. */
    result: jsonb("result").notNull(),
    /** Main cause (core/research/signal-reviews). */
    cause: text("cause").notNull(),
    explanation: text("explanation").notNull(),
    /** Sources behind the cause: [{ title, url, publishedOn }]. */
    evidence: jsonb("evidence").notNull(),
    /** Who wrote it, e.g. "Claude via the Orion connector". */
    source: text("source").notNull(),
    rejectedAt: timestamp("rejected_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One standing review per mark; a rejected one makes room for another.
    uniqueIndex("signal_reviews_mark_uq").on(t.userId, t.outlookId, t.months).where(sql`rejected_at is null`),
    check("signal_reviews_months", sql`months in (1, 3, 6, 12)`),
    check("signal_reviews_explanation_length", sql`char_length(explanation) between 1 and 2000`),
    pgPolicy("signal_reviews_select_own", { for: "select", to: authenticatedRole, using: sql`${t.userId} = ${authUid}` }),
    pgPolicy("signal_reviews_insert_own", { for: "insert", to: authenticatedRole, withCheck: sql`${t.userId} = ${authUid}` }),
    pgPolicy("signal_reviews_update_own", { for: "update", to: authenticatedRole, using: sql`${t.userId} = ${authUid}`, withCheck: sql`${t.userId} = ${authUid}` }),
  ],
).enableRLS();
