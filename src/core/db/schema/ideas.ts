import { sql } from "drizzle-orm";
import { check, date, index, pgEnum, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";
import { securities } from "./market";

// Idea pipeline (Stage D discovery, issue #203): every step of an idea
// (spotted, triaged, researched, decided, dropped) with ollie's reason. A
// permanent record: rows are never changed or deleted (trigger), so passed-over
// ideas keep their reasons. User-owned with row-level security; audited.

export const ideaStageEnum = pgEnum("idea_stage", ["spotted", "triaged", "researched", "decided", "dropped"]);

const own = (userId: unknown) => sql`${userId} = ${authUid}`;

export const ideaSteps = pgTable(
  "idea_steps",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    stage: ideaStageEnum("stage").notNull(),
    reason: text("reason").notNull(),
    /** Where the idea came from; set on "spotted" steps only. */
    source: text("source"),
    occurredOn: date("occurred_on").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idea_steps_user_security_idx").on(t.userId, t.securityId, t.createdAt),
    check("idea_steps_reason_length", sql`char_length(btrim(reason)) between 1 and 1000`),
    check("idea_steps_source", sql`(stage = 'spotted') = (source is not null) and (source is null or char_length(btrim(source)) between 1 and 300)`),
    pgPolicy("idea_steps_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("idea_steps_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
  ],
).enableRLS();
