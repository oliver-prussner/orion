import { sql } from "drizzle-orm";
import { check, index, jsonb, pgEnum, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid, authUsers } from "drizzle-orm/supabase";
import { currencyCheck, currencyCode, id, timestamps } from "./columns";

/**
 * Orion's user record, one per Supabase Auth user (D-001, D-017). Rows are created
 * by server code for allow-listed people only; a signed-in user can read and
 * update their own row and nobody else's.
 */
export const users = pgTable(
  "users",
  {
    id: uuid("id")
      .primaryKey()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    email: text("email").notNull().unique(),
    displayName: text("display_name"),
    reportingCurrency: currencyCode("reporting_currency").notNull().default("AUD"),
    timeZone: text("time_zone").notNull().default("Australia/Sydney"),
    /** Dashboard widgets in order, each shown or hidden (issue #105); null means the default layout. Read through the Dashboard module, which ignores what it does not know. */
    dashboardLayout: jsonb("dashboard_layout").$type<{ id: string; visible: boolean }[]>(),
    ...timestamps(),
  },
  (t) => [
    check("users_reporting_currency_format", currencyCheck("reporting_currency")),
    pgPolicy("users_select_own", { for: "select", to: authenticatedRole, using: sql`${t.id} = ${authUid}` }),
    pgPolicy("users_update_own", {
      for: "update",
      to: authenticatedRole,
      using: sql`${t.id} = ${authUid}`,
      withCheck: sql`${t.id} = ${authUid}`,
    }),
  ],
);

export const auditActorEnum = pgEnum("audit_actor", ["user", "system", "automation"]);
export const auditActionEnum = pgEnum("audit_action", ["create", "update", "delete", "automation_run"]);

/**
 * Append-only record of every create, update and delete of user data and every
 * automation run (CLAUDE.md §6). A database trigger blocks updates and deletes.
 */
export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    // Restrict: the audit trail must outlive accidental deletes.
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    actor: auditActorEnum("actor").notNull(),
    action: auditActionEnum("action").notNull(),
    /** Table or concept changed, e.g. "transactions". */
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    /** Free text such as an automation name or import batch reference. */
    context: text("context"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("audit_log_user_occurred_idx").on(t.userId, t.occurredAt),
    index("audit_log_entity_idx").on(t.entityType, t.entityId),
    pgPolicy("audit_log_select_own", { for: "select", to: authenticatedRole, using: sql`${t.userId} = ${authUid}` }),
    pgPolicy("audit_log_insert_own", { for: "insert", to: authenticatedRole, withCheck: sql`${t.userId} = ${authUid}` }),
  ],
);
