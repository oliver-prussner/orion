import { sql } from "drizzle-orm";
import { check, customType, date, index, integer, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id, timestamps } from "./columns";
import { users } from "./core";

// Document inbox (roadmap B3, issue #30): CommSec contract notes sent from
// ollie's Gmail by a Google Apps Script with a private key. Documents wait here
// until ollie imports them into an account or dismisses them. User-owned with
// row-level security; the server checks the key and writes as that user.

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
  // postgres.js sends a Buffer as bytea; a plain Uint8Array would be sent as an array.
  toDriver: (value) => Buffer.from(value.buffer, value.byteOffset, value.byteLength),
  fromDriver: (value) => new Uint8Array(value),
});

const own = (userId: unknown) => sql`${userId} = ${authUid}`;

/** Keys that let a script deliver documents. Only a SHA-256 of the key is kept. */
export const inboxKeys = pgTable(
  "inbox_keys",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    keyHash: text("key_hash").notNull(),
    label: text("label").notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("inbox_keys_hash_uq").on(t.keyHash),
    check("inbox_keys_hash_format", sql`key_hash ~ '^[0-9a-f]{64}$'`),
    check("inbox_keys_label_length", sql`char_length(btrim(label)) between 1 and 80`),
    pgPolicy("inbox_keys_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("inbox_keys_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("inbox_keys_update_own", { for: "update", to: authenticatedRole, using: own(t.userId), withCheck: own(t.userId) }),
    pgPolicy("inbox_keys_delete_own", { for: "delete", to: authenticatedRole, using: own(t.userId) }),
  ],
).enableRLS();

export const inboxDocuments = pgTable(
  "inbox_documents",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    fileName: text("file_name").notNull(),
    fileSha256: text("file_sha256").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    content: bytea("content").notNull(),
    /** The email it came from, as the script reported it. */
    emailSubject: text("email_subject"),
    emailDate: timestamp("email_date", { withTimezone: true }),
    /** pending: waiting for ollie; unreadable: Orion could not read it (see problem); imported; dismissed. */
    status: text("status").notNull().default("pending"),
    problem: text("problem"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("inbox_documents_user_sha_uq").on(t.userId, t.fileSha256),
    index("inbox_documents_user_status_idx").on(t.userId, t.status),
    check("inbox_documents_kind", sql`kind in ('contract_note')`),
    check("inbox_documents_status", sql`status in ('pending', 'unreadable', 'imported', 'dismissed')`),
    check("inbox_documents_problem", sql`(status = 'unreadable') = (problem is not null)`),
    check("inbox_documents_size", sql`size_bytes between 1 and 1048576 and size_bytes = octet_length(content)`),
    check("inbox_documents_sha_format", sql`file_sha256 ~ '^[0-9a-f]{64}$'`),
    check("inbox_documents_file_name_length", sql`char_length(file_name) between 1 and 200`),
    pgPolicy("inbox_documents_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("inbox_documents_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("inbox_documents_update_own", { for: "update", to: authenticatedRole, using: own(t.userId), withCheck: own(t.userId) }),
    pgPolicy("inbox_documents_delete_own", { for: "delete", to: authenticatedRole, using: own(t.userId) }),
  ],
).enableRLS();

/**
 * Alert and investor-relations emails from ollie's Gmail (issue #250), sent by
 * the same Apps Script and key. Kept once per Gmail message with the text as
 * received and Orion's reading of it; the events thread turns pending rows into
 * events and marks them converted. A trigger to look further, never the record.
 */
export const inboxEmails = pgTable(
  "inbox_emails",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Gmail's message id, as the script reported it. */
    messageId: text("message_id").notNull(),
    fromAddress: text("from_address").notNull(),
    subject: text("subject").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull(),
    /** The Sydney date it was sent on (events' occurred_on). */
    sentOn: date("sent_on").notNull(),
    /** Plain text of the email, cut to 20,000 characters. */
    bodyText: text("body_text").notNull(),
    links: text("links").array().notNull().default(sql`'{}'::text[]`),
    /** Orion's reading (src/core/sources/email-alerts.ts). */
    kind: text("kind").notNull(),
    code: text("code"),
    headline: text("headline").notNull(),
    link: text("link"),
    /** pending: not yet an event; converted: an event was made (event_id); ignored: ollie or the events thread set it aside. */
    status: text("status").notNull().default("pending"),
    eventId: uuid("event_id"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("inbox_emails_user_message_uq").on(t.userId, t.messageId),
    index("inbox_emails_user_status_idx").on(t.userId, t.status, t.sentAt),
    check("inbox_emails_kind", sql`kind in ('announcement', 'price', 'volume', 'ex_dividend', 'ir_email', 'unknown')`),
    check("inbox_emails_status", sql`status in ('pending', 'converted', 'ignored')`),
    check("inbox_emails_converted_has_event", sql`(status = 'converted') = (event_id is not null)`),
    check("inbox_emails_sizes", sql`char_length(message_id) between 1 and 200 and char_length(subject) <= 1000 and char_length(body_text) <= 20000 and char_length(headline) between 1 and 300`),
    check("inbox_emails_code_format", sql`code is null or code ~ '^[A-Z0-9]{3,6}$'`),
    pgPolicy("inbox_emails_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("inbox_emails_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("inbox_emails_update_own", { for: "update", to: authenticatedRole, using: own(t.userId), withCheck: own(t.userId) }),
    pgPolicy("inbox_emails_delete_own", { for: "delete", to: authenticatedRole, using: own(t.userId) }),
  ],
).enableRLS();
