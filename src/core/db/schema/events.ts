import { sql } from "drizzle-orm";
import { check, date, index, jsonb, pgEnum, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { materialityEnum } from "./automations";
import { id, timestamps } from "./columns";
import { users } from "./core";
import { securities } from "./market";
import { entities } from "./relationships";

// Event spine (Stage C, issue #199; ARCHITECTURE §12.1). One table for every
// dated thing that happened to a company or market: announcements, filings,
// insider trades, short positions, macro releases and links ollie shares.
// Two kinds of row, as in the announcements design it replaces (draft PR 178):
// rows ollie types in (user_id set, owned, audited, deletable) and rows from a
// free public source (user_id null, shared market data every signed-in user
// may read, written only by server jobs, stored once per provider id).
// Point in time (§12.7): occurred_on is when it happened, published_at when it
// became public, retrieved_at when Orion learnt it. Corrections are new rows.

export const eventKindEnum = pgEnum("event_kind", ["announcement", "filing", "insider_trade", "short_position", "macro_release", "shared_link", "public_record"]);
export const eventCategoryEnum = pgEnum("event_category", ["results", "periodic_report", "dividend", "capital", "takeover", "guidance", "governance", "ownership", "other"]);
export const eventStatusEnum = pgEnum("event_status", ["active", "withdrawn"]);

const readable = (userId: unknown) => sql`${userId} is null or ${userId} = ${authUid}`;
const own = (userId: unknown) => sql`${userId} = ${authUid}`;

export const events = pgTable(
  "events",
  {
    id: id(),
    /** Null for rows from a public source (shared); the owner for typed-in rows. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    kind: eventKindEnum("kind").notNull(),
    category: eventCategoryEnum("category").notNull().default("other"),
    /** The date it happened at the exchange or company (plain date). */
    occurredOn: date("occurred_on").notNull(),
    /** When the source made it public, if known. */
    publishedAt: timestamp("published_at", { withTimezone: true }),
    /** When Orion learnt of it. */
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull().defaultNow(),
    title: text("title").notNull(),
    /** Price sensitive or otherwise likely to move the price: material; routine: info. */
    materiality: materialityEnum("materiality").notNull().default("notable"),
    status: eventStatusEnum("status").notNull().default("active"),
    /** "manual", or the provider id (e.g. "sec-edgar"). */
    source: text("source").notNull(),
    /** For typed rows, where ollie read it (e.g. "ASX announcements page"). */
    sourceDescription: text("source_description"),
    url: text("url"),
    /** The provider's own id (e.g. SEC accession number), so a provider row is stored once. */
    externalId: text("external_id"),
    /** Provider fields kept as received (e.g. { form: "8-K", items: "2.02" }). */
    details: jsonb("details").notNull().default({}),
    ...timestamps(),
  },
  (t) => [
    index("events_occurred_idx").on(t.occurredOn),
    uniqueIndex("events_source_external_id").on(t.source, t.externalId).where(sql`external_id is not null`),
    check("events_title_length", sql`char_length(btrim(title)) between 1 and 300`),
    check("events_url_https", sql`url is null or url ~ '^https://'`),
    check("events_manual_owned", sql`(source = 'manual') = (user_id is not null)`),
    check("events_manual_source", sql`source <> 'manual' or char_length(btrim(coalesce(source_description, ''))) between 1 and 500`),
    check("events_provider_id", sql`source = 'manual' or external_id is not null`),
    pgPolicy("events_select_readable", { for: "select", to: authenticatedRole, using: readable(t.userId) }),
    pgPolicy("events_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("events_delete_own", { for: "delete", to: authenticatedRole, using: own(t.userId) }),
  ],
).enableRLS();

/**
 * What an event is about: a security, or one of ollie's entities (a theme,
 * commodity, person or unlisted company; ARCHITECTURE §12.2, issue #253).
 * Security links have the event's owner (null for public sources); entity
 * links are always ollie's own, even on a public event, because entities are.
 */
export const eventLinks = pgTable(
  "event_links",
  {
    id: id(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id").references(() => securities.id),
    entityId: uuid("entity_id").references(() => entities.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("event_links_event_security_uq").on(t.eventId, t.securityId),
    uniqueIndex("event_links_event_entity_uq").on(t.eventId, t.entityId),
    index("event_links_security_idx").on(t.securityId),
    index("event_links_entity_idx").on(t.entityId),
    check("event_links_one_target", sql`(security_id is null) <> (entity_id is null)`),
    check("event_links_entity_owned", sql`entity_id is null or user_id is not null`),
    pgPolicy("event_links_select_readable", { for: "select", to: authenticatedRole, using: readable(t.userId) }),
    pgPolicy("event_links_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("event_links_delete_own", { for: "delete", to: authenticatedRole, using: own(t.userId) }),
  ],
).enableRLS();
