import { investmentPolicyRepository, SUGGESTED_POLICY, type PolicyVersion } from "@/core/db/repositories/investment-policy";
import { journalRepository } from "@/core/db/repositories/journal";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { checkPolicy, groupDigits, limitRoutes, policyRuleLevel, priceText, toDecimal, type Decimal, type LimitRoute, type Parcel, type PlainDate, type PolicyLimits, type PolicyPosition, type PolicyRuleLevel, type PolicyRuleResult } from "@/core/finance";
import { holdingCorrelations } from "./correlations";
import { expectedReturnsNow, RANKING_YEARS, type ExpectedReturnNow } from "./expected-returns";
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
): { results: PolicyRuleResult[]; positions: PolicyPosition[]; unpriced: string[] } {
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
  return { results: checkPolicy(limits, positions, movesTogether), positions, unpriced: [...unpriced].sort() };
}

/** Parcels and unit values for the capital gain of a sale: only companies held in one account, because the oldest shares go first in each account. */
function saleInputs(accounts: readonly AccountSnapshot[]): { parcels: Map<string, readonly Parcel[]>; unitValues: Map<string, Decimal> } {
  const parcels = new Map<string, readonly Parcel[]>();
  const unitValues = new Map<string, Decimal>();
  const seen = new Set<string>();
  for (const account of accounts) {
    for (const h of account.valuation?.holdings ?? []) {
      if (seen.has(h.securityId)) {
        parcels.delete(h.securityId);
        continue;
      }
      seen.add(h.securityId);
      if (h.marketValue === null || !h.quantity.greaterThan(0)) continue;
      unitValues.set(h.securityId, h.marketValue.dividedBy(h.quantity));
      parcels.set(h.securityId, (account.ledger?.parcels ?? []).filter((p) => p.securityId === h.securityId));
    }
  }
  return { parcels, unitValues };
}

export interface PortfolioRule {
  readonly result: PolicyRuleResult;
  readonly level: PolicyRuleLevel;
}

export interface BelowRequired {
  readonly securityId: string;
  readonly label: string;
  /** Yearly, as fractions. */
  readonly expectedReturn: Decimal;
  readonly required: Decimal;
  /** Fall to the bear value, as a fraction; null when not known. */
  readonly downside: Decimal | null;
  /** Share of everything held, in percent. */
  readonly sharePercent: Decimal;
}

/**
 * The companies held whose expected yearly return is below the required one,
 * the largest first (D-207). A hold, buy or sell written down on or after the
 * day of the valuation settles it until the company is valued again.
 */
export function belowRequiredReturn(
  requiredPercent: Decimal | null,
  positions: readonly Pick<PolicyPosition, "securityId" | "label" | "value">[],
  expected: ReadonlyMap<string, Pick<ExpectedReturnNow, "expectedReturn" | "downside" | "valuedOn">>,
  decisions: readonly { readonly securityId: string; readonly action: string; readonly decidedOn: string }[],
): BelowRequired[] {
  if (!requiredPercent) return [];
  const required = requiredPercent.dividedBy(100);
  const total = positions.reduce((s, p) => s.plus(p.value), toDecimal(0));
  const held = new Map<string, { label: string; value: Decimal }>();
  for (const p of positions) held.set(p.securityId, { label: p.label, value: p.value.plus(held.get(p.securityId)?.value ?? 0) });
  const out: BelowRequired[] = [];
  for (const [securityId, { label, value }] of held) {
    const e = expected.get(securityId);
    if (!e?.expectedReturn || !value.greaterThan(0) || e.expectedReturn.greaterThanOrEqualTo(required)) continue;
    if (decisions.some((d) => d.securityId === securityId && ["hold", "buy", "sell"].includes(d.action) && d.decidedOn >= e.valuedOn)) continue;
    out.push({ securityId, label, expectedReturn: e.expectedReturn, required, downside: e.downside, sharePercent: value.dividedBy(total).times(100) });
  }
  return out.sort((a, b) => b.sharePercent.comparedTo(a.sharePercent));
}

/** What Orion expects of such a holding, in one or two sentences. */
export function belowRequiredText(b: BelowRequired, suggested: boolean): string {
  const pc = (fraction: Decimal) => `${fraction.times(100).toDecimalPlaces(1).toString()}%`;
  const earns = b.expectedReturn.isNegative() ? `lose about ${pc(b.expectedReturn.abs())} a year` : `return about ${pc(b.expectedReturn)} a year`;
  const falls = b.downside?.greaterThan(0) ? ` In its bad case it falls ${b.downside.times(100).toFixed(0)}%.` : "";
  return `Your valuation expects it to ${earns} over ${RANKING_YEARS} years, below the ${pc(b.required)} ${suggested ? "Orion suggests asking for" : "you require"}.${falls} It is ${b.sharePercent.toFixed(0)}% of what you own.`;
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
      /** What it takes to get back within each limit that is over (D-184). */
      readonly routes: readonly LimitRoute[];
      /** The currency of the amounts in `routes`. */
      readonly currency: string;
      /** Companies held that are expected to return less than the policy requires, and were not decided on since they were valued (D-207). */
      readonly belowRequired: readonly BelowRequired[];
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
  const [securities, sectors, expected, together, decisions] = await Promise.all([
    securityMasterRepository(db).findByIds(ids),
    sectorsRepository(db, userId).forSecurities(ids),
    expectedReturnsNow(db, userId, ids, asOf),
    holdingCorrelations(db, ids, asOf),
    journalRepository(db, userId).allDecisions(),
  ]);
  const speculative = new Map<string, boolean>();
  for (const [id, e] of expected) if (e.riskTier !== null) speculative.set(id, e.riskTier === "speculative");
  const policy = saved ?? SUGGESTED_POLICY;
  const { results, positions, unpriced } = portfolioPolicyCheck(policy, healthy, securities, sectors, speculative, together.groups);
  return {
    status: "checked",
    policy,
    suggested: saved === null,
    rules: rankRules(results),
    routes: limitRoutes({ limits: policy, positions, movesTogether: together.groups, asOf, ...saleInputs(healthy) }),
    currency: currencies[0]!,
    belowRequired: belowRequiredReturn(policy.requiredReturnPercent, positions, expected, decisions),
    unpriced,
    skipped: snapshot.accounts.filter((a) => a.problem).map((a) => a.account.name),
  };
}

/** Why a limit cannot be checked, and where the missing part comes from. */
export function unknownRuleText(r: PolicyRuleResult): string {
  const who = r.offenders.join(", ");
  return r.rule === "max_speculative" ? `No risk level for ${who} yet: it is set in the valuation` : `No sector recorded for ${who}`;
}

/** One line describing a checked rule, for lists and alerts. */
export function ruleText(rule: PortfolioRule): string {
  const r = rule.result;
  const label = RULE_LABELS[r.rule];
  const limit = `${r.limitPercent.toDecimalPlaces(1).toString()}%`;
  const now = r.actualPercent === null ? null : `${r.actualPercent.toDecimalPlaces(1).toString()}%`;
  switch (rule.level) {
    case "over":
      return `${label}: ${now}, over the ${limit} limit (${r.offenders.join(", ")})`;
    case "near":
      return `${label}: ${now}, close to the ${limit} limit`;
    case "within":
      return `${label}: ${now}, within the ${limit} limit`;
    case "unknown":
      return `${label}: unknown. ${unknownRuleText(r)}`;
  }
}

/** One line on every limit the portfolio is over, for the weekly briefing; null when it is over none. */
export function overLimitsHeadline(rules: PortfolioRules): string | null {
  if (rules.status !== "checked") return null;
  const over = rules.rules.filter((r) => r.level === "over");
  return over.length === 0 ? null : `Over ${rules.suggested ? "the limits Orion suggests" : "your limits"}. ${over.map(ruleText).join(". ")}.`;
}

const dollars = (v: Decimal, currency: string) => priceText(v.toDecimalPlaces(0, 2), currency, 0);
const units = (v: Decimal) => groupDigits(v, v.decimalPlaces());
const percent = (v: Decimal) => `${v.toDecimalPlaces(1).toString()}%`;
const list = (labels: readonly string[]) => (labels.length < 2 ? labels.join("") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`);

export interface RouteText {
  /** Selling part and putting the money into something else. */
  readonly sell: string;
  /** The capital gain that sale would make; null for a group or sector, or when it cannot be worked out. */
  readonly gain: string | null;
  /** Why keeping the money as cash takes more. */
  readonly keepCash: string;
  /** Adding new money elsewhere, selling nothing. */
  readonly add: string;
  /** What is left once each company is back at its own limit. */
  readonly after: string | null;
}

/** A route in plain sentences: arithmetic on ollie's own limits, never a suggestion to trade. `date` writes a date for the reader. */
export function routeText(route: LimitRoute, currency: string, date: (d: PlainDate) => string = (d) => d): RouteText {
  const { sale, sellAndKeepCash: cash, members } = route;
  const what = sale ? `${units(sale.units)} of ${units(sale.unitsHeld)} ${route.label} shares, about ${dollars(route.sellAndReinvest, currency)}` : `about ${dollars(route.sellAndReinvest, currency)} of ${members.length > 1 ? `${list(members)} between them` : list(members)}`;
  const outside = route.rule === "max_position" ? "other investments that have room" : route.rule === "max_sector" ? "other sectors" : "investments outside this group";
  const gained = sale && !sale.gain.isNegative();
  const discount = !sale || !gained || sale.gain.isZero()
    ? ""
    : sale.allDiscountableFrom !== null
      ? ` So far ${sale.discountableGain.isZero() ? "none" : dollars(sale.discountableGain, currency)} of it is on shares held past 12 months; from ${date(sale.allDiscountableFrom)} all of it would be.`
      : " All the shares with a gain are past 12 months, so the discount applies.";
  return {
    sell: `Sell ${what}, and put the money into ${outside}.`,
    gain: sale ? `That sale would make a capital ${gained ? "gain" : "loss"} of about ${dollars(sale.gain.abs(), currency)} before brokerage.${discount}` : null,
    keepCash:
      cash.status === "works"
        ? `If you keep the money as cash, it takes about ${dollars(cash.amount, currency)}, because your limits count investments only.`
        : cash.status === "others_go_over"
          ? `If you keep the money as cash, ${list(cash.labels)} would go over the limit too, because your limits count investments only.`
          : "Keeping the money as cash cannot get you there: what is left is too small for this limit.",
    add: `Or sell nothing and add about ${dollars(route.addElsewhere, currency)} of new money to ${outside}.`,
    after: route.percentAfterCompanies === null ? null : `With each company back at its own limit, this would be ${percent(route.percentAfterCompanies)}, ${route.percentAfterCompanies.greaterThan(route.limitPercent) ? "still over" : "within the limit"}.`,
  };
}
