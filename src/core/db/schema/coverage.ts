import { sql } from "drizzle-orm";
import { pgEnum, pgPolicy, pgTable, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id, timestamps } from "./columns";
import { users } from "./core";
import { securities } from "./market";

/**
 * Coverage tiers (ARCHITECTURE §12.6, PRODUCT_SPEC §16, issue #253): universe
 * (cheap data only), monitored (holdings and watchlists: events and alerts),
 * covered (full research and valuation). Jobs spend provider calls and AI time
 * by tier. The tier is worked out from what ollie holds, watches and has
 * researched (`coverageTier`); a row here pins a different tier by hand.
 */
export const coverageTierEnum = pgEnum("coverage_tier", ["universe", "monitored", "covered"]);

const own = (userId: unknown) => sql`${userId} = ${authUid}`;

export const coverageTiers = pgTable(
  "coverage_tiers",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id),
    tier: coverageTierEnum("tier").notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("coverage_tiers_user_security_uq").on(t.userId, t.securityId),
    pgPolicy("coverage_tiers_select_own", { for: "select", to: authenticatedRole, using: own(t.userId) }),
    pgPolicy("coverage_tiers_insert_own", { for: "insert", to: authenticatedRole, withCheck: own(t.userId) }),
    pgPolicy("coverage_tiers_update_own", { for: "update", to: authenticatedRole, using: own(t.userId), withCheck: own(t.userId) }),
    pgPolicy("coverage_tiers_delete_own", { for: "delete", to: authenticatedRole, using: own(t.userId) }),
  ],
).enableRLS();
