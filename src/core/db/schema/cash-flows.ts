import { sql } from "drizzle-orm";
import { check, date, numeric, pgEnum, pgPolicy, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { currencyCheck, currencyCode, id, timestamps } from "./columns";
import { users } from "./core";
import { securities } from "./market";

// Quarterly cash flow reports (Stage C, issue #198; PRODUCT_SPEC §19): the
// figures of an ASX Appendix 4C or 5B, entered by hand with their source, for
// cash runway and dilution. Amounts in whole currency units as reported;
// outflows negative. One row per security and quarter; a correction is a
// delete and a new entry, both audited. User-owned with row-level security.

export const cashFlowFormEnum = pgEnum("cash_flow_form", ["4C", "5B"]);

const own = (userId: unknown) => sql`${userId} = ${authUid}`;

export const cashFlowReports = pgTable(
  "cash_flow_reports",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    form: cashFlowFormEnum("form").notNull(),
    quarterEnded: date("quarter_ended").notNull(),
    currency: currencyCode("currency").notNull(),
    cash: numeric("cash").notNull(),
    operating: numeric("operating").notNull(),
    investing: numeric("investing").notNull(),
    financing: numeric("financing"),
    unusedFacilities: numeric("unused_facilities").notNull().default("0"),
    /** Shares on issue at the quarter's end, for the dilution estimate. */
    sharesOnIssue: numeric("shares_on_issue"),
    sourceDescription: text("source_description").notNull(),
    sourceUrl: text("source_url"),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("cash_flow_reports_quarter_uq").on(t.userId, t.securityId, t.quarterEnded),
    check("cash_flow_reports_currency", currencyCheck("currency")),
    check("cash_flow_reports_amounts", sql`cash >= 0 and unused_facilities >= 0 and (shares_on_issue is null or shares_on_issue > 0)`),
    check("cash_flow_reports_source_length", sql`char_length(btrim(source_description)) between 1 and 500`),
    check("cash_flow_reports_source_url", sql`source_url is null or source_url ~ '^https://'`),
    pgPolicy("cash_flow_reports_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("cash_flow_reports_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("cash_flow_reports_delete_own", { for: "delete", to: authenticatedRole, using: own(t.userId) }),
  ],
).enableRLS();
