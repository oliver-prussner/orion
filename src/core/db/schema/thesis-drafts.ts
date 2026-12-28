import { sql } from "drizzle-orm";
import { check, index, jsonb, pgEnum, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";
import { securities } from "./market";
import { researchVersions, theses } from "./research";

// Theses proposed through the Orion connector (D-035 drafts only, D-064). A
// draft is never a thesis: ollie saves it as their own, or discards it. Only
// one waits per company; a newer proposal replaces it.

export const thesisDraftStatusEnum = pgEnum("thesis_draft_status", ["pending", "saved", "discarded"]);

const own = (userId: unknown) => sql`${userId} = ${authUid}`;

export const thesisDrafts = pgTable(
  "thesis_drafts",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    statement: text("statement").notNull(),
    wouldChangeMyMind: text("would_change_my_mind").notNull(),
    sellConditions: text("sell_conditions"),
    /** Pillars with indicators and kill criteria; shape in src/core/theses/structure.ts. */
    pillars: jsonb("pillars").notNull(),
    /** The published research the proposal rests on. */
    researchVersionId: uuid("research_version_id").references(() => researchVersions.id, { onDelete: "restrict" }),
    /** Who proposed it, e.g. "Claude via the Orion connector". */
    proposer: text("proposer").notNull(),
    status: thesisDraftStatusEnum("status").notNull().default("pending"),
    /** The thesis version ollie saved from this draft. */
    thesisId: uuid("thesis_id").references(() => theses.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("thesis_drafts_one_pending_uq").on(t.userId, t.securityId).where(sql`status = 'pending'`),
    index("thesis_drafts_user_status_idx").on(t.userId, t.status),
    check("thesis_drafts_text", sql`char_length(btrim(statement)) between 1 and 4000 and char_length(btrim(would_change_my_mind)) between 1 and 4000 and (sell_conditions is null or char_length(sell_conditions) <= 4000)`),
    check("thesis_drafts_pillars_array", sql`jsonb_typeof(pillars) = 'array' and jsonb_array_length(pillars) between 1 and 3`),
    check("thesis_drafts_proposer_length", sql`char_length(proposer) between 1 and 200`),
    check("thesis_drafts_decided", sql`(status = 'pending') = (decided_at is null)`),
    pgPolicy("thesis_drafts_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("thesis_drafts_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("thesis_drafts_update_own", { for: "update", to: authenticatedRole, using: own(t.userId), withCheck: own(t.userId) }),
  ],
).enableRLS();
