import { sql } from "drizzle-orm";
import { check, index, jsonb, pgEnum, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";
import { securities } from "./market";
import { valuationVersions } from "./valuations";

// DCF inputs proposed through the Orion connector (issue #249, D-035 drafts
// only). A draft is never a valuation version: ollie opens it in the valuation
// form, changes what they want and saves it as their own version, or discards
// it. Inputs are kept exactly as checked when the draft was saved.

export const valuationDraftStatusEnum = pgEnum("valuation_draft_status", ["pending", "used", "discarded"]);

const own = (userId: unknown) => sql`${userId} = ${authUid}`;

export const valuationDrafts = pgTable(
  "valuation_drafts",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    /** core/valuation ValuationInputs, checked by runValuation when saved. */
    inputs: jsonb("inputs").notNull(),
    /** Why these assumptions, in the proposer's words. */
    notes: text("notes"),
    /** Who proposed it, e.g. "Claude via the Orion connector". */
    source: text("source").notNull(),
    status: valuationDraftStatusEnum("status").notNull().default("pending"),
    /** The version ollie saved from this draft. */
    usedVersionId: uuid("used_version_id").references(() => valuationVersions.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    index("valuation_drafts_user_security_status_idx").on(t.userId, t.securityId, t.status),
    check("valuation_drafts_notes_length", sql`notes is null or char_length(notes) <= 5000`),
    check("valuation_drafts_source_length", sql`char_length(source) between 1 and 200`),
    check("valuation_drafts_decided", sql`(status = 'pending') = (decided_at is null)`),
    check("valuation_drafts_used_version", sql`(status = 'used') = (used_version_id is not null)`),
    pgPolicy("valuation_drafts_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("valuation_drafts_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("valuation_drafts_update_own", { for: "update", to: authenticatedRole, using: own(t.userId), withCheck: own(t.userId) }),
  ],
).enableRLS();
