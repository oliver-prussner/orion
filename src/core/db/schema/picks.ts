import { sql } from "drizzle-orm";
import { check, date, index, integer, numeric, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";
import { securities } from "./market";

// Orion's weekly picks, as recorded at the time (accountability, D-052): what
// was picked, at what price, score and buy-below price, and the reason, bear
// case and kill criterion given. The track record is measured from these rows
// and stored prices. Immutable (a trigger refuses update and delete, except
// when the owning user is deleted). User-owned with row-level security.
export const pickRecords = pgTable(
  "pick_records",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Monday of the pick's week (Australia/Sydney). */
    weekOf: date("week_of").notNull(),
    /** 1 = top pick of the week. */
    rank: integer("rank").notNull(),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    /** Held, watched or found when picked. */
    followed: text("followed").notNull(),
    opportunityScore: numeric("opportunity_score").notNull(),
    action: text("action").notNull(),
    confidence: text("confidence").notNull(),
    /** The close the pick was made at. */
    price: numeric("price").notNull(),
    priceDate: date("price_date").notNull(),
    currency: text("currency").notNull(),
    buyBelow: numeric("buy_below"),
    riskRating: integer("risk_rating"),
    topReason: text("top_reason").notNull(),
    bearCase: text("bear_case"),
    killCriterion: text("kill_criterion"),
    /** What the pick is measured against (an index fund on the pick's market). */
    benchmarkSecurityId: uuid("benchmark_security_id").references(() => securities.id),
    benchmarkLabel: text("benchmark_label"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("pick_records_week_security_uq").on(t.userId, t.weekOf, t.securityId),
    index("pick_records_user_week_idx").on(t.userId, t.weekOf),
    check("pick_records_rank", sql`rank between 1 and 10`),
    check("pick_records_followed", sql`followed in ('held', 'watched', 'found')`),
    check("pick_records_price_positive", sql`price > 0`),
    check("pick_records_risk_rating", sql`risk_rating is null or risk_rating between 1 and 5`),
    pgPolicy("pick_records_select_own", { for: "select", to: authenticatedRole, using: sql`${t.userId} = ${authUid}` }),
    pgPolicy("pick_records_insert_own", { for: "insert", to: authenticatedRole, withCheck: sql`${t.userId} = ${authUid}` }),
  ],
).enableRLS();
