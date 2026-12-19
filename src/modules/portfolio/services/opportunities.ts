import { rankOpportunities, type Decimal, type Health, type OpportunityCandidate, type OpportunityRanking } from "@/core/finance";
import type { ExpectedReturnNow } from "@/core/portfolio";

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
  readonly expected: ExpectedReturnNow | null;
  readonly thesis: Health | null | undefined;
  /** Latest opportunity score run (capped score and action), when one exists. */
  readonly score?: { readonly value: Decimal | null; readonly action: string; readonly asOf: string } | null;
}

export interface OpportunityView {
  readonly ranking: OpportunityRanking;
  readonly rows: ReadonlyMap<string, OpportunityRow>;
}

export function opportunityView(rows: readonly OpportunityRow[], requiredReturnPercent: Decimal | null): OpportunityView {
  const candidates: OpportunityCandidate[] = rows.map((r) => ({
    securityId: r.securityId,
    label: r.label,
    held: r.held,
    expectedReturn: r.expected?.expectedReturn ?? null,
    downside: r.expected?.downside ?? null,
    unrankedReason: r.expected === null ? "No valuation saved yet." : (r.expected.reason ?? undefined),
    opportunityScore: r.score?.value ?? null,
  }));
  return { ranking: rankOpportunities(candidates, requiredReturnPercent), rows: new Map(rows.map((r) => [r.securityId, r])) };
}
