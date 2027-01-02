import { sql } from "drizzle-orm";
import { check, date, index, numeric, pgEnum, pgPolicy, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id, timestamps } from "./columns";
import { users } from "./core";
import { events } from "./events";
import { securities } from "./market";

// Management credibility ledger (issue #254, PRODUCT_SPEC §18): what a
// company's management guided or promised, by when, and what was delivered.
// A promise is entered once; its outcome is recorded once and then the row is
// fixed (database trigger), so the hit rate cannot be rewritten after the fact.
// Claude records both too, each with a quote Orion found on the page (D-192);
// an outcome Claude recorded can be taken back by ollie, never altered.

export const promiseKindEnum = pgEnum("promise_kind", ["guidance", "milestone"]);
export const promiseOutcomeEnum = pgEnum("promise_outcome", ["delivered", "partly", "missed"]);

const own = (userId: unknown) => sql`${userId} = ${authUid}`;

export const managementPromises = pgTable(
  "management_promises",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    kind: promiseKindEnum("kind").notNull(),
    /** What was promised, in management's terms, e.g. "FY27 production 180-200 kt". */
    statement: text("statement").notNull(),
    /** When it was said. */
    madeOn: date("made_on").notNull(),
    /** By when it was due. */
    dueBy: date("due_by").notNull(),
    /** Where it was said, e.g. "FY26 results presentation, slide 4". */
    sourceDescription: text("source_description").notNull(),
    sourceUrl: text("source_url"),
    /** The announcement event it came from, when stored. */
    eventId: uuid("event_id").references(() => events.id),
    outcome: promiseOutcomeEnum("outcome"),
    /** When it was delivered, or found missed. */
    resolvedOn: date("resolved_on"),
    resolutionNote: text("resolution_note"),
    resolutionSource: text("resolution_source"),
    /** The number guided, in `target_unit`, so a program can judge the result (D-192); null for a milestone or one typed in without. */
    targetLow: numeric("target_low"),
    targetHigh: numeric("target_high"),
    targetUnit: text("target_unit"),
    /** Whether a higher or a lower number than guided is the better one. */
    targetBetter: text("target_better", { enum: ["higher", "lower"] }),
    /** What was reported against the target, in the same unit. */
    actual: numeric("actual"),
    recordedBy: text("recorded_by", { enum: ["user", "claude"] }).notNull().default("user"),
    outcomeBy: text("outcome_by", { enum: ["user", "claude"] }),
    ...timestamps(),
  },
  (t) => [
    index("management_promises_user_security_idx").on(t.userId, t.securityId),
    check("management_promises_statement_length", sql`char_length(btrim(statement)) between 1 and 500`),
    check("management_promises_source_length", sql`char_length(btrim(source_description)) between 1 and 500`),
    check("management_promises_source_url", sql`source_url is null or source_url ~ '^https://'`),
    check("management_promises_dates", sql`due_by >= made_on`),
    check("management_promises_resolved", sql`(outcome is null) = (resolved_on is null) and (outcome is null) = (resolution_source is null)`),
    check("management_promises_resolution_source", sql`resolution_source is null or char_length(btrim(resolution_source)) between 1 and 500`),
    check("management_promises_note_length", sql`resolution_note is null or char_length(resolution_note) <= 1000`),
    check("management_promises_target", sql`(target_better is null and target_low is null and target_high is null and target_unit is null) or (target_unit is not null and ((target_better = 'higher' and target_low is not null) or (target_better = 'lower' and target_high is not null)) and (target_low is null or target_high is null or target_low <= target_high))`),
    check("management_promises_recorded_by", sql`recorded_by in ('user', 'claude') and (outcome_by is null or outcome_by in ('user', 'claude')) and (outcome is not null or (outcome_by is null and actual is null))`),
    pgPolicy("management_promises_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("management_promises_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("management_promises_update_own", { for: "update", to: authenticatedRole, using: own(t.userId), withCheck: own(t.userId) }),
    pgPolicy("management_promises_delete_own", { for: "delete", to: authenticatedRole, using: own(t.userId) }),
  ],
).enableRLS();
