import { sql } from "drizzle-orm";
import { check, date, index, jsonb, numeric, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id } from "./columns";
import { users } from "./core";
import { ideaSignals } from "./ideas";
import { securities } from "./market";

// Outcome estimates (D-054): for each recorded signal, what Orion expected to
// follow, written down once before the result is known. The record is measured
// from these rows and stored prices. Immutable (trigger), user-owned with
// row-level security, audited.
export const signalOutlooks = pgTable(
  "signal_outlooks",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    signalId: uuid("signal_id")
      .notNull()
      .references(() => ideaSignals.id, { onDelete: "cascade" }),
    /** Which rules made the estimate, so a later change of method can be told apart. */
    method: text("method").notNull(),
    madeOn: date("made_on").notNull(),
    /** Yearly volatility behind the range, as a fraction. */
    volatility: numeric("volatility").notNull(),
    volatilityBasis: text("volatility_basis").notNull(),
    /** Per horizon: expected, 50% and 80% ranges and the chance of beating the benchmark, as decimal text. */
    estimates: jsonb("estimates").notNull(),
    /** The study used, its finding and the caution, as written then. */
    basis: jsonb("basis").notNull(),
    benchmarkSecurityId: uuid("benchmark_security_id").references(() => securities.id),
    benchmarkLabel: text("benchmark_label"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("signal_outlooks_signal_uq").on(t.signalId),
    index("signal_outlooks_user_idx").on(t.userId, t.madeOn),
    check("signal_outlooks_volatility", sql`volatility > 0`),
    check("signal_outlooks_volatility_basis", sql`volatility_basis in ('own_prices', 'assumed')`),
    pgPolicy("signal_outlooks_select_own", { for: "select", to: authenticatedRole, using: sql`${t.userId} = ${authUid}` }),
    pgPolicy("signal_outlooks_insert_own", { for: "insert", to: authenticatedRole, withCheck: sql`${t.userId} = ${authUid}` }),
  ],
).enableRLS();
