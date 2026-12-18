import { sql } from "drizzle-orm";
import { check, integer, jsonb, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";
import { retrospectives } from "./retrospectives";

// Research checklist versions (roadmap C5, issue #99). ollie's own checklist is
// added to the research template's instructions; each change is a new,
// immutable version that can link the lesson that motivated it.

export const researchChecklistVersions = pgTable(
  "research_checklist_versions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** 1, 2, 3... per user. The highest is the checklist in use. */
    versionNumber: integer("version_number").notNull(),
    /** The full checklist after the change, one instruction per item. */
    items: jsonb("items").$type<string[]>().notNull(),
    /** What changed and why. */
    changeSummary: text("change_summary").notNull(),
    /** The lesson that motivated the change, if any. */
    retrospectiveId: uuid("retrospective_id").references(() => retrospectives.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("research_checklist_versions_user_number_uq").on(t.userId, t.versionNumber),
    check("research_checklist_versions_number_positive", sql`version_number > 0`),
    check("research_checklist_versions_items_array", sql`jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 50`),
    check("research_checklist_versions_summary", sql`length(btrim(change_summary)) > 0 and char_length(change_summary) <= 2000`),
    pgPolicy("research_checklist_versions_select_own", { for: "select", to: authenticatedRole, using: sql`${t.userId} = ${authUid}` }),
    pgPolicy("research_checklist_versions_insert_own", { for: "insert", to: authenticatedRole, withCheck: sql`${t.userId} = ${authUid}` }),
  ],
).enableRLS();
