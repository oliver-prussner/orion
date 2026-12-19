import { and, eq, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { auditLog, coverageTiers } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export type CoverageTier = (typeof coverageTiers.$inferSelect)["tier"];
export const COVERAGE_TIERS: readonly CoverageTier[] = ["universe", "monitored", "covered"];

export const COVERAGE_TIER_LABELS: Record<CoverageTier, string> = {
  universe: "Universe (prices only)",
  monitored: "Monitored (events and alerts)",
  covered: "Covered (full research and valuation)",
};

export interface CoverageFacts {
  held: boolean;
  watched: boolean;
  /** Has research or a valuation. */
  researched: boolean;
  /** A tier ollie set by hand, if any. */
  pinned: CoverageTier | null;
}

export interface Coverage {
  tier: CoverageTier;
  pinned: boolean;
  reason: string;
}

/**
 * The tier of one security for one user (ARCHITECTURE §12.6, issue #253): a
 * pinned tier wins; otherwise researched or valued companies are covered,
 * holdings and watchlist companies are monitored, and the rest is universe.
 */
export function coverageTier(facts: CoverageFacts): Coverage {
  if (facts.pinned) return { tier: facts.pinned, pinned: true, reason: "Set by hand" };
  if (facts.researched) return { tier: "covered", pinned: false, reason: "Has research or a valuation" };
  if (facts.held) return { tier: "monitored", pinned: false, reason: "Held" };
  if (facts.watched) return { tier: "monitored", pinned: false, reason: "On a watchlist" };
  return { tier: "universe", pinned: false, reason: "Not held, watched or researched" };
}

type FactsRow = {
  security_id: string;
  held: boolean;
  watched: boolean;
  researched: boolean;
  pinned: CoverageTier | null;
};

function rowsOf<T>(result: unknown): T[] {
  return Array.isArray(result) ? (result as T[]) : ((result as { rows: T[] }).rows ?? []);
}

/** Coverage tiers per security, for one user; pins are audited. */
export function coverageRepository(db: Database, userId: string) {
  return {
    /** Tier of every security the user holds, watches, researched, valued or pinned (others are universe). */
    async all(): Promise<Map<string, Coverage>> {
      const result = await db.execute<FactsRow>(sql`
        with facts as (
          select security_id, 'held' as fact from transactions where user_id = ${userId} and security_id is not null
          union all select related_security_id, 'held' from transactions where user_id = ${userId} and related_security_id is not null
          union all select security_id, 'watched' from watchlist_items where user_id = ${userId}
          union all select security_id, 'researched' from research_reports where user_id = ${userId}
          union all select security_id, 'researched' from valuation_versions where user_id = ${userId}
          union all select security_id, 'pinned' from coverage_tiers where user_id = ${userId}
        )
        select f.security_id,
          bool_or(f.fact = 'held') as held,
          bool_or(f.fact = 'watched') as watched,
          bool_or(f.fact = 'researched') as researched,
          (select c.tier::text from coverage_tiers c where c.user_id = ${userId} and c.security_id = f.security_id) as pinned
        from facts f group by f.security_id`);
      return new Map(rowsOf<FactsRow>(result).map((r) => [r.security_id, coverageTier({ held: r.held, watched: r.watched, researched: r.researched, pinned: r.pinned })]));
    },

    async forSecurity(securityId: string): Promise<Coverage> {
      return (await this.all()).get(securityId) ?? coverageTier({ held: false, watched: false, researched: false, pinned: null });
    },

    /** Pins a tier by hand, or with null goes back to the worked-out tier. */
    async pin(securityId: string, tier: CoverageTier | null): Promise<void> {
      if (tier !== null && !COVERAGE_TIERS.includes(tier)) throw new RangeError(`unknown coverage tier: ${String(tier)}`);
      await db.transaction(async (tx) => {
        const [before] = await tx.select().from(coverageTiers).where(and(eq(coverageTiers.userId, userId), eq(coverageTiers.securityId, securityId)));
        if (tier === null) {
          if (!before) return;
          await tx.delete(coverageTiers).where(eq(coverageTiers.id, before.id));
          await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "coverage_tiers", entityId: before.id, before: { securityId, tier: before.tier } });
          return;
        }
        if (before?.tier === tier) return;
        if (before) {
          await tx.update(coverageTiers).set({ tier }).where(eq(coverageTiers.id, before.id));
          await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "coverage_tiers", entityId: before.id, before: { securityId, tier: before.tier }, after: { securityId, tier } });
          return;
        }
        const [row] = await tx.insert(coverageTiers).values({ userId, securityId, tier }).returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "coverage_tiers", entityId: row!.id, after: { securityId, tier } });
      });
    },
  };
}

export type CoverageRepository = ReturnType<typeof coverageRepository>;
