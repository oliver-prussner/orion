import { sql } from "drizzle-orm";
import { pgPolicy, pgTable, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id, timestamps } from "./columns";
import { users } from "./core";
import { securities } from "./market";

// When ollie last marked a company's "What changed" timeline as read
// (accumulating knowledge): the research page and the weekly briefing show
// what is new since then. User-owned; every change is audited.

const own = (userId: unknown) => sql`${userId} = ${authUid}`;

export const securitySeen = pgTable(
  "security_seen",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    seenAt: timestamp("seen_at", { withTimezone: true }).notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("security_seen_user_security_uq").on(t.userId, t.securityId),
    pgPolicy("security_seen_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("security_seen_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("security_seen_update_own", { for: "update", to: authenticatedRole, using: own(t.userId), withCheck: own(t.userId) }),
    pgPolicy("security_seen_delete_own", { for: "delete", to: authenticatedRole, using: own(t.userId) }),
  ],
).enableRLS();
