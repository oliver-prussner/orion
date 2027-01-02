import { rankOpportunities, switchHurdle, type Decimal, type Health, type OpportunityCandidate, type OpportunityRanking } from "@/core/finance";
import { RANKING_YEARS, type ExpectedReturnNow } from "@/core/portfolio";

/**
 * Opportunity-cost ranking (Stage C decision quality, issue #194): holdings
 * and watched securities on one list, ranked on expected return at today's
 * price, with downside, risk tier and thesis health beside each.
 */

export interface OpportunityRow {
  readonly securityId: string;
  readonly label: string;
  readonly name: string;
  readonly held: boolean;
  /** An index fund: Orion values companies only. */
  readonly isFund?: boolean;
  readonly expected: ExpectedReturnNow | null;
  readonly thesis: Health | null | undefined;
  /** Latest opportunity score run (capped score and action), when one exists. */
  readonly score?: { readonly value: Decimal | null; readonly action: string; readonly asOf: string } | null;
}

/** What swapping a holding for something better takes once the tax on selling it is paid (D-202). */
export interface Swap {
  /** Tax as a share of the sale, above zero. */
  readonly taxShare: Decimal;
  /** Yearly return the replacement needs to match keeping the holding. */
  readonly needs: Decimal;
  /** The better alternatives that reach it. */
  readonly clear: readonly string[];
}

export interface OpportunityView {
  readonly ranking: OpportunityRanking;
  /** For holdings with better alternatives whose sale would be taxed. */
  readonly swaps: ReadonlyMap<string, Swap>;
  readonly rows: ReadonlyMap<string, OpportunityRow>;
}

export function opportunityView(rows: readonly OpportunityRow[], requiredReturnPercent: Decimal | null, taxShares: ReadonlyMap<string, Decimal> = new Map()): OpportunityView {
  const candidates: OpportunityCandidate[] = rows.map((r) => ({
    securityId: r.securityId,
    label: r.label,
    held: r.held,
    expectedReturn: r.expected?.expectedReturn ?? null,
    downside: r.expected?.downside ?? null,
    unrankedReason: r.isFund ? "An index fund: Orion values companies only, so it is never ranked." : r.expected === null ? "No valuation saved yet." : (r.expected.reason ?? undefined),
    opportunityScore: r.score?.value ?? null,
  }));
  const ranking = rankOpportunities(candidates, requiredReturnPercent);
  const swaps = new Map<string, Swap>();
  for (const r of ranking.ranked) {
    const taxShare = taxShares.get(r.securityId);
    if (r.betterAlternatives.length === 0 || !taxShare?.greaterThan(0)) continue;
    const needs = switchHurdle(r.expectedReturn, taxShare, RANKING_YEARS);
    swaps.set(r.securityId, { taxShare, needs, clear: r.betterAlternatives.filter((label) => ranking.ranked.some((o) => o.label === label && o.expectedReturn.greaterThan(needs))) });
  }
  return { ranking, swaps, rows: new Map(rows.map((r) => [r.securityId, r])) };
}
