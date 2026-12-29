import { pgPolicy, pgTable, primaryKey, timestamp, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { users } from "./core";
import { securities } from "./market";

// Drafts ollie dismissed on "Waiting for you" (D-143). The draft itself is
// untouched, whichever table it is in, so its id has no foreign key. Taking a
// dismissal back deletes the row; a newer draft has a new id and is asked again.

const own = (userId: unknown) => sql`${userId} = ${authUid}`;

export const setAsideDrafts = pgTable(
  "set_aside_drafts",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    draftId: uuid("draft_id").notNull(),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    setAsideAt: timestamp("set_aside_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.draftId] }),
    pgPolicy("set_aside_drafts_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("set_aside_drafts_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("set_aside_drafts_delete_own", { for: "delete", to: authenticatedRole, using: own(t.userId) }),
  ],
).enableRLS();
