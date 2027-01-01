import { sql } from "drizzle-orm";
import { check, date, index, numeric, pgEnum, pgPolicy, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";

// First looks (D-155): companies Claude valued roughly and what it made of
// them. Kept by listing, not security id: most are never followed, and adding
// them to the security master would make Orion fetch data for them. A record:
// a company looked at again gets a new row, and no row is changed, except
// that one saved by mistake is marked withdrawn (D-174).

export const firstLookVerdictEnum = pgEnum("first_look_verdict", ["full_case", "on_hold", "set_aside"]);

const own = (userId: unknown) => sql`${userId} = ${authUid}`;

export const firstLooks = pgTable(
  "first_looks",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    exchangeCode: text("exchange_code").notNull(),
    ticker: text("ticker").notNull(),
    companyName: text("company_name").notNull(),
    lookedOn: date("looked_on").notNull(),
    currency: text("currency").notNull(),
    price: numeric("price").notNull(),
    priceDate: date("price_date").notNull(),
    /** Rough values a share. All three, or none when the look stopped before a value. */
    bear: numeric("bear"),
    base: numeric("base"),
    bull: numeric("bull"),
    verdict: firstLookVerdictEnum("verdict").notNull(),
    reason: text("reason").notNull(),
    /** Worth another look at or under this price, or when this has happened. */
    lookAgainBelow: numeric("look_again_below"),
    lookAgainWhen: text("look_again_when"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Saved with a mistake in it: kept, but shown and counted nowhere. */
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    withdrawnReason: text("withdrawn_reason"),
  },
  (t) => [
    index("first_looks_user_listing_idx").on(t.userId, t.exchangeCode, t.ticker, t.lookedOn),
    check("first_looks_price_positive", sql`price > 0`),
    check("first_looks_values", sql`(bear is null) = (base is null) and (base is null) = (bull is null) and (base is null or (bear <= base and base <= bull))`),
    check("first_looks_reason_length", sql`char_length(btrim(reason)) between 1 and 1000`),
    check("first_looks_withdrawn", sql`(withdrawn_at is null) = (withdrawn_reason is null)`),
    pgPolicy("first_looks_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("first_looks_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("first_looks_update_own", { for: "update", to: authenticatedRole, using: own(t.userId), withCheck: own(t.userId) }),
  ],
).enableRLS();
