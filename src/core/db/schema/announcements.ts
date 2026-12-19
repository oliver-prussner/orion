import { sql } from "drizzle-orm";
import { boolean, check, date, index, pgEnum, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id, timestamps } from "./columns";
import { users } from "./core";
import { securities } from "./market";

// Company announcements (roadmap C6, issue #101). One store for two kinds of
// row: announcements ollie types in by hand (user_id set, owned, audited) and
// filings from a free public source such as SEC EDGAR (user_id null, public
// market data every signed-in user may read, written only by server jobs).
// A paid ASX announcements feed is parked until ollie decides to spend money.

export const announcementCategoryEnum = pgEnum("announcement_category", [
  "results",
  "periodic_report",
  "dividend",
  "capital",
  "takeover",
  "guidance",
  "governance",
  "other",
]);

const readable = (userId: unknown) => sql`${userId} is null or ${userId} = ${authUid}`;
const own = (userId: unknown) => sql`${userId} = ${authUid}`;

export const announcements = pgTable(
  "announcements",
  {
    id: id(),
    /** Null for provider filings (shared public data); the owner for hand-entered rows. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    /** Release date at the exchange (plain date). */
    publishedDate: date("published_date").notNull(),
    headline: text("headline").notNull(),
    category: announcementCategoryEnum("category").notNull(),
    /** The exchange's price-sensitive flag, or ollie's judgement for a typed entry. */
    priceSensitive: boolean("price_sensitive").notNull().default(false),
    /** "manual", or the provider id (e.g. "sec-edgar"). */
    source: text("source").notNull(),
    /** For typed entries, where it was read (e.g. "ASX announcements page"). */
    sourceDescription: text("source_description"),
    url: text("url"),
    /** The provider's own id (SEC accession number), so a filing is stored once. */
    externalId: text("external_id"),
    /** Provider's form type, e.g. "8-K" (null for typed entries). */
    formType: text("form_type"),
    /** When a provider filing was accepted, if known. */
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    index("announcements_security_date_idx").on(t.securityId, t.publishedDate),
    uniqueIndex("announcements_source_external_id").on(t.source, t.externalId).where(sql`external_id is not null`),
    check("announcements_headline_length", sql`char_length(btrim(headline)) between 1 and 300`),
    check("announcements_url_https", sql`url is null or url ~ '^https://'`),
    check("announcements_manual_owned", sql`(source = 'manual') = (user_id is not null)`),
    check("announcements_manual_source", sql`source <> 'manual' or char_length(btrim(coalesce(source_description, ''))) between 1 and 500`),
    check("announcements_provider_id", sql`source = 'manual' or external_id is not null`),
    pgPolicy("announcements_select_readable", { for: "select", to: authenticatedRole, using: readable(t.userId) }),
    pgPolicy("announcements_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("announcements_update_own", { for: "update", to: authenticatedRole, using: own(t.userId), withCheck: own(t.userId) }),
    pgPolicy("announcements_delete_own", { for: "delete", to: authenticatedRole, using: own(t.userId) }),
  ],
).enableRLS();
