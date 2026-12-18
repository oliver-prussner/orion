import { sql } from "drizzle-orm";
import { check, date, index, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";
import { securities } from "./market";
import { investmentDecisions } from "./research";
import { valuationVersions } from "./valuations";

// Lessons log (roadmap C5, issue #98, PRODUCT_SPEC §12): a retrospective on a
// company or one decision, written once results are in. A permanent record like
// decisions: database triggers refuse update and delete. User-owned with
// row-level security.

export const retrospectives = pgTable(
  "retrospectives",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    /** The decision looked back on, if the retrospective is about one. */
    decisionId: uuid("decision_id").references(() => investmentDecisions.id, { onDelete: "restrict" }),
    /** The valuation whose forecasts were checked, if any. */
    valuationVersionId: uuid("valuation_version_id").references(() => valuationVersions.id, { onDelete: "restrict" }),
    /** The day it was written (Sydney). */
    writtenOn: date("written_on").notNull(),
    wentRight: text("went_right"),
    wentWrong: text("went_wrong"),
    /** Which assumptions failed. */
    failedAssumptions: text("failed_assumptions"),
    lessons: text("lessons").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("retrospectives_user_security_idx").on(t.userId, t.securityId, t.writtenOn),
    check("retrospectives_lessons_not_blank", sql`length(btrim(lessons)) > 0`),
    check(
      "retrospectives_lengths",
      sql`char_length(lessons) <= 4000 and coalesce(char_length(went_right), 0) <= 4000 and coalesce(char_length(went_wrong), 0) <= 4000 and coalesce(char_length(failed_assumptions), 0) <= 4000`,
    ),
    pgPolicy("retrospectives_select_own", { for: "select", to: authenticatedRole, using: sql`${t.userId} = ${authUid}` }),
    pgPolicy("retrospectives_insert_own", { for: "insert", to: authenticatedRole, withCheck: sql`${t.userId} = ${authUid}` }),
  ],
).enableRLS();
