import { sql } from "drizzle-orm";
import { check, date, index, integer, jsonb, pgEnum, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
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

// The opportunity card (intelligence design Phase 1): ollie's ten questions per
// idea, each answered with an evidence category or marked unknown. Versioned:
// a save is a new row, never an update, so what was known when is kept.
export const ideaCards = pgTable(
  "idea_cards",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    versionNumber: integer("version_number").notNull(),
    /** The ten answers, keyed by question (IDEA_CARD_FIELDS in core/research/idea-card), checked by Zod. */
    answers: jsonb("answers").notNull(),
    /** Who wrote it: ollie, or a signal (its code, e.g. "director_buying"). */
    source: text("source").notNull(),
    /** When the information first became available, when known: the earliest published time of the development. */
    firstAvailableOn: date("first_available_on"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("idea_cards_version_uq").on(t.userId, t.securityId, t.versionNumber),
    check("idea_cards_version_positive", sql`version_number > 0`),
    check("idea_cards_source_length", sql`char_length(btrim(source)) between 1 and 100`),
    pgPolicy("idea_cards_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("idea_cards_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
  ],
).enableRLS();

// Signals (intelligence design Phase 1): each time a rule in
// core/research/signals fires for a security. One row per signal and source
// item (`reference`: the notice, report or valuation version it came from), so
// a daily scan records it once. A new opportunity signal opens an idea and
// writes its first card. Permanent record (trigger), user-owned, audited.
export const ideaSignals = pgTable(
  "idea_signals",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    /** SIGNAL_KINDS in core/research/signals. */
    kind: text("kind").notNull(),
    direction: text("direction").notNull(),
    reference: text("reference").notNull(),
    summary: text("summary").notNull(),
    firstAvailableOn: date("first_available_on").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("idea_signals_once_uq").on(t.userId, t.securityId, t.kind, t.reference),
    check("idea_signals_direction", sql`direction in ('opportunity', 'warning')`),
    check("idea_signals_summary_length", sql`char_length(btrim(summary)) between 1 and 1000`),
    pgPolicy("idea_signals_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("idea_signals_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
  ],
).enableRLS();
