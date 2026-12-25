import { investmentPolicyRepository, SUGGESTED_POLICY, type PolicyVersion } from "@/core/db/repositories/investment-policy";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { checkPolicy, policyRuleLevel, type PlainDate, type PolicyLimits, type PolicyPosition, type PolicyRuleLevel, type PolicyRuleResult } from "@/core/finance";
import { holdingCorrelations } from "./correlations";
import { expectedReturnsNow } from "./expected-returns";
import { portfolioSnapshot, type AccountSnapshot, type PortfolioDatabase, type PortfolioSnapshot } from "./snapshot";

/**
 * Portfolio rules (issue #236): each limit of the investment policy checked
 * against today's holdings, with a level for display. Shared by the Dashboard,
 * the policy page and any other module that shows policy limits.
 */

export const RULE_LABELS: Record<PolicyRuleResult["rule"], string> = {
  max_position: "Largest position",
  max_moves_together: "Holdings that move together",
  max_sector: "Largest sector",
  max_speculative: "Speculative ideas combined",
};

type SecurityInfo = { ticker: string; type?: string };

/**
 * The policy check for the whole portfolio: every healthy account given, a
 * security held in several accounts counted once. Unpriced holdings are left
 * out and named. Index ETFs and other funds are exempt from the single-company limit and need no sector or risk tier.
 */
export function portfolioPolicyCheck(
  limits: PolicyLimits,
  accounts: readonly AccountSnapshot[],
  securities: ReadonlyMap<string, SecurityInfo>,
  sectors: ReadonlyMap<string, string>,
  speculative: ReadonlyMap<string, boolean> = new Map(),
  movesTogether?: readonly (readonly string[])[],
): { results: PolicyRuleResult[]; unpriced: string[] } {
  const positions: PolicyPosition[] = [];
  const unpriced = new Set<string>();
  for (const account of accounts) {
    for (const h of account.valuation?.holdings ?? []) {
      const label = securities.get(h.securityId)?.ticker ?? "Unknown";
      if (h.marketValue === null) {
        unpriced.add(label);
        continue;
      }
      positions.push({
        securityId: h.securityId,
        label,
        value: h.marketValue,
        sector: sectors.get(h.securityId) ?? null,
        speculative: speculative.get(h.securityId) ?? null,
        fund: securities.get(h.securityId)?.type === "etf",
      });
    }
  }
  return { results: checkPolicy(limits, positions, movesTogether), unpriced: [...unpriced].sort() };
}

export interface PortfolioRule {
  readonly result: PolicyRuleResult;
  readonly level: PolicyRuleLevel;
}

export type PortfolioRules =
  | { readonly status: "no-accounts" }
  | { readonly status: "mixed-currencies"; readonly currencies: readonly string[] }
  | {
      readonly status: "checked";
      readonly policy: PolicyVersion;
      /** True while ollie has not saved a policy and Orion's suggested one is used. */
      readonly suggested: boolean;
      /** One per limit the policy sets, worst first (over, unknown, near, within). */
      readonly rules: readonly PortfolioRule[];
      readonly unpriced: readonly string[];
      /** Accounts left out until their ledger problem is fixed. */
      readonly skipped: readonly string[];
    };

const ORDER: Record<PolicyRuleLevel, number> = { over: 0, unknown: 1, near: 2, within: 3 };
const RULE_ORDER: Record<PolicyRuleResult["rule"], number> = { max_position: 0, max_moves_together: 1, max_sector: 2, max_speculative: 3 };

/** Orders rules worst first, then in the policy's own order. */
export function rankRules(results: readonly PolicyRuleResult[]): PortfolioRule[] {
  return results
    .map((result) => ({ result, level: policyRuleLevel(result) }))
    .sort((a, b) => ORDER[a.level] - ORDER[b.level] || RULE_ORDER[a.result.rule] - RULE_ORDER[b.result.rule]);
}

/**
 * Loads and checks the policy in force (or the suggested one) against the
 * holdings on `asOf`. A holding counts as speculative when its latest valuation
 * says so (risk tier, issue #192), and as unknown when it has no valuation.
 * Pass the snapshot when the caller already has it for the same date.
 */
export async function loadPortfolioRules(db: PortfolioDatabase, userId: string, asOf: PlainDate, given?: PortfolioSnapshot): Promise<PortfolioRules> {
  const [snapshot, saved] = await Promise.all([given ?? portfolioSnapshot(db, userId, asOf), investmentPolicyRepository(db, userId).current()]);
  const healthy = snapshot.accounts.filter((a) => !a.problem);
  if (healthy.length === 0) return { status: "no-accounts" };
  const currencies = [...new Set(healthy.map((a) => a.account.baseCurrency))].sort();
  if (currencies.length > 1) return { status: "mixed-currencies", currencies };
  const ids = [...new Set(healthy.flatMap((a) => (a.valuation?.holdings ?? []).map((h) => h.securityId)))];
  const [securities, sectors, expected, together] = await Promise.all([
    securityMasterRepository(db).findByIds(ids),
    sectorsRepository(db, userId).forSecurities(ids),
    expectedReturnsNow(db, userId, ids, asOf),
    holdingCorrelations(db, ids, asOf),
  ]);
  const speculative = new Map<string, boolean>();
  for (const [id, e] of expected) if (e.riskTier !== null) speculative.set(id, e.riskTier === "speculative");
  const policy = saved ?? SUGGESTED_POLICY;
  const { results, unpriced } = portfolioPolicyCheck(policy, healthy, securities, sectors, speculative, together.groups);
  return {
    status: "checked",
    policy,
    suggested: saved === null,
    rules: rankRules(results),
    unpriced,
    skipped: snapshot.accounts.filter((a) => a.problem).map((a) => a.account.name),
  };
}

/** One line describing a checked rule, for lists and alerts. */
export function ruleText(rule: PortfolioRule): string {
  const r = rule.result;
  const label = RULE_LABELS[r.rule];
  const limit = `${r.limitPercent.toDecimalPlaces(1).toString()}%`;
  const now = r.actualPercent === null ? null : `${r.actualPercent.toDecimalPlaces(1).toString()}%`;
  switch (rule.level) {
    case "over":
      return `${label}: over the ${limit} limit at ${now} (${r.offenders.join(", ")})`;
    case "near":
      return `${label}: ${now}, close to the ${limit} limit`;
    case "within":
      return `${label}: ${now}, within the ${limit} limit`;
    case "unknown":
      return `${label}: unknown, ${r.rule === "max_speculative" ? "no risk tier" : "no sector"} recorded for ${r.offenders.join(", ")}`;
  }
}
