import { sql } from "drizzle-orm";
import { check, date, index, jsonb, pgEnum, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";
import { evidenceCategoryEnum } from "./evidence";
import { securities } from "./market";
import { relationshipKindEnum, relationships } from "./relationships";

// Company links proposed through the Orion connector (D-035 drafts only,
// issue #204 links). A draft is never a link: ollie accepts it on the company
// page, which records the link as their own, or discards it. The other side is
// kept as proposed (a listed company, or a name and kind); an entity is only
// created when ollie accepts.

export const linkDraftStatusEnum = pgEnum("link_draft_status", ["pending", "accepted", "discarded"]);

const own = (userId: unknown) => sql`${userId} = ${authUid}`;

export const linkDrafts = pgTable(
  "link_drafts",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The company whose page shows the proposal. */
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    kind: relationshipKindEnum("kind").notNull(),
    /** Whether the company above is the link's "from" or "to" side. */
    thisIs: text("this_is").notNull(),
    /** "security" or an entity kind (theme, commodity, person ...). */
    otherKind: text("other_kind").notNull(),
    otherSecurityId: uuid("other_security_id").references(() => securities.id),
    otherName: text("other_name"),
    category: evidenceCategoryEnum("category").notNull(),
    /** { type, url, title, publisher, publishedOn } as the link's source would take it. */
    source: jsonb("source"),
    note: text("note"),
    validFrom: date("valid_from"),
    /** Who proposed it, e.g. "Claude via the Orion connector". */
    proposer: text("proposer").notNull(),
    status: linkDraftStatusEnum("status").notNull().default("pending"),
    /** The link ollie recorded from this draft. */
    relationshipId: uuid("relationship_id").references(() => relationships.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    index("link_drafts_user_security_status_idx").on(t.userId, t.securityId, t.status),
    check("link_drafts_this_is", sql`this_is in ('from', 'to')`),
    check("link_drafts_other", sql`(other_kind = 'security') = (other_security_id is not null) and (other_kind = 'security' or char_length(btrim(other_name)) between 1 and 200)`),
    check("link_drafts_not_self", sql`other_security_id is distinct from security_id`),
    check("link_drafts_note_length", sql`note is null or char_length(note) <= 1000`),
    check("link_drafts_proposer_length", sql`char_length(proposer) between 1 and 200`),
    check("link_drafts_decided", sql`(status = 'pending') = (decided_at is null)`),
    pgPolicy("link_drafts_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("link_drafts_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("link_drafts_update_own", { for: "update", to: authenticatedRole, using: own(t.userId), withCheck: own(t.userId) }),
  ],
).enableRLS();
