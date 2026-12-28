import { sql } from "drizzle-orm";
import { check, date, index, pgEnum, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";
import { securities } from "./market";

// News since a company's research that Claude read and found changes nothing
// (D-068). A proposal does nothing until ollie agrees; then the "Needs
// re-research" queue ignores news and price moves up to `covers_through`.
// Results are never covered: they always need the work redone.

export const newsCheckStatusEnum = pgEnum("news_check_status", ["pending", "agreed", "dismissed"]);

const own = (userId: unknown) => sql`${userId} = ${authUid}`;

export const newsChecks = pgTable(
  "news_checks",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    /** Why the news does not change the research, with its size against the company. */
    note: text("note").notNull(),
    sourceUrl: text("source_url").notNull(),
    /** Date of the newest news the check read. */
    coversThrough: date("covers_through", { mode: "string" }).notNull(),
    proposer: text("proposer").notNull(),
    status: newsCheckStatusEnum("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("news_checks_one_pending_uq").on(t.userId, t.securityId).where(sql`status = 'pending'`),
    index("news_checks_user_status_idx").on(t.userId, t.status),
    check("news_checks_text", sql`char_length(btrim(note)) between 1 and 1000 and source_url like 'https://%' and char_length(source_url) <= 2000 and char_length(proposer) between 1 and 200`),
    check("news_checks_decided", sql`(status = 'pending') = (decided_at is null)`),
    pgPolicy("news_checks_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("news_checks_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("news_checks_update_own", { for: "update", to: authenticatedRole, using: own(t.userId), withCheck: own(t.userId) }),
  ],
).enableRLS();
