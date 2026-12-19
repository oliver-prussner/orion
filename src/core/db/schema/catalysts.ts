import { sql } from "drizzle-orm";
import { boolean, check, date, index, pgEnum, pgPolicy, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id, timestamps } from "./columns";
import { users } from "./core";
import { securities } from "./market";

// Catalyst calendar (roadmap D3, issue #115): dated company events ollie wants
// to be reminded of, each with where the date comes from. Entered by hand for
// now; dates from a provider or announcements wait for C6. Working records:
// editable and deletable, with audit entries. User-owned with row-level security.

export const catalystKindEnum = pgEnum("catalyst_kind", ["results", "agm", "ex_dividend", "dividend_payment", "investor_day", "other"]);

const own = (userId: unknown) => sql`${userId} = ${authUid}`;

export const catalystEvents = pgTable(
  "catalyst_events",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    kind: catalystKindEnum("kind").notNull(),
    /** The event's date at the exchange (plain date). */
    eventDate: date("event_date").notNull(),
    /** False while the date is only expected (e.g. "results usually in late August"). */
    confirmed: boolean("confirmed").notNull().default(false),
    title: text("title").notNull(),
    /** Where the date comes from, e.g. "ASX announcement 12 Aug 2027: Appendix 4E date". */
    sourceDescription: text("source_description").notNull(),
    sourceUrl: text("source_url"),
    ...timestamps(),
  },
  (t) => [
    index("catalyst_events_user_date_idx").on(t.userId, t.eventDate),
    check("catalyst_events_title_length", sql`char_length(btrim(title)) between 1 and 200`),
    check("catalyst_events_source_length", sql`char_length(btrim(source_description)) between 1 and 500`),
    check("catalyst_events_source_url", sql`source_url is null or source_url ~ '^https://'`),
    pgPolicy("catalyst_events_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("catalyst_events_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("catalyst_events_update_own", { for: "update", to: authenticatedRole, using: own(t.userId), withCheck: own(t.userId) }),
    pgPolicy("catalyst_events_delete_own", { for: "delete", to: authenticatedRole, using: own(t.userId) }),
  ],
).enableRLS();
