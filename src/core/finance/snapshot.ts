import type { CurrencyCode } from "./currency";
import { Decimal } from "./decimal";
import type { DailyValue } from "./valuation";

/**
 * Totals for one day's valuation (dashboard and holdings summaries). Holdings
 * without a price are kept apart rather than valued at zero or at cost, so a
 * partial total is never shown as the whole portfolio.
 */
export interface ValuationSummary {
  readonly baseCurrency: CurrencyCode;
  /** Number of open holdings. */
  readonly holdings: number;
  /** Holdings with a usable price (and exchange rate). */
  readonly priced: number;
  /** Market value of the priced holdings. */
  readonly pricedValue: Decimal;
  /** Cost base of the priced holdings. */
  readonly pricedCostBase: Decimal;
  /** pricedValue - pricedCostBase. */
  readonly unrealisedGain: Decimal;
  /** Unrealised gain as a fraction of the priced cost base; null when that cost base is zero. */
  readonly unrealisedReturn: Decimal | null;
  /** Cost base of holdings that have no price yet. */
  readonly unpricedCostBase: Decimal;
  /** Total cost base of all open holdings. */
  readonly costBase: Decimal;
  /** True when every holding has a price, so pricedValue is the whole portfolio's value. */
  readonly complete: boolean;
}

const ZERO = new Decimal(0);

export function summariseValuation(baseCurrency: CurrencyCode, day: Pick<DailyValue, "holdings">): ValuationSummary {
  let pricedValue = ZERO;
  let pricedCostBase = ZERO;
  let unpricedCostBase = ZERO;
  let priced = 0;
  for (const h of day.holdings) {
    if (h.marketValue === null) {
      unpricedCostBase = unpricedCostBase.plus(h.costBase);
    } else {
      priced++;
      pricedValue = pricedValue.plus(h.marketValue);
      pricedCostBase = pricedCostBase.plus(h.costBase);
    }
  }
  const unrealisedGain = pricedValue.minus(pricedCostBase);
  return {
    baseCurrency,
    holdings: day.holdings.length,
    priced,
    pricedValue,
    pricedCostBase,
    unrealisedGain,
    unrealisedReturn: pricedCostBase.isZero() ? null : unrealisedGain.dividedBy(pricedCostBase),
    unpricedCostBase,
    costBase: pricedCostBase.plus(unpricedCostBase),
    complete: priced === day.holdings.length,
  };
}

/** Adds summaries in the same base currency (for example several accounts). Throws if the currencies differ. */
export function combineValuationSummaries(baseCurrency: CurrencyCode, summaries: readonly ValuationSummary[]): ValuationSummary {
  let holdings = 0;
  let priced = 0;
  let pricedValue = ZERO;
  let pricedCostBase = ZERO;
  let unpricedCostBase = ZERO;
  for (const s of summaries) {
    if (s.baseCurrency !== baseCurrency) throw new Error(`Cannot combine a ${s.baseCurrency} summary into ${baseCurrency}`);
    holdings += s.holdings;
    priced += s.priced;
    pricedValue = pricedValue.plus(s.pricedValue);
    pricedCostBase = pricedCostBase.plus(s.pricedCostBase);
    unpricedCostBase = unpricedCostBase.plus(s.unpricedCostBase);
  }
  const unrealisedGain = pricedValue.minus(pricedCostBase);
  return {
    baseCurrency,
    holdings,
    priced,
    pricedValue,
    pricedCostBase,
    unrealisedGain,
    unrealisedReturn: pricedCostBase.isZero() ? null : unrealisedGain.dividedBy(pricedCostBase),
    unpricedCostBase,
    costBase: pricedCostBase.plus(unpricedCostBase),
    complete: priced === holdings,
  };
}

/** Each priced holding's share of the priced value, largest first. Empty when nothing is priced. */
export function holdingWeights(day: Pick<DailyValue, "holdings">): { securityId: string; weight: Decimal }[] {
  const priced = day.holdings.filter((h) => h.marketValue !== null);
  const total = priced.reduce((sum, h) => sum.plus(h.marketValue!), ZERO);
  if (total.isZero()) return [];
  return priced
    .map((h) => ({ securityId: h.securityId, weight: h.marketValue!.dividedBy(total) }))
    .sort((a, b) => b.weight.comparedTo(a.weight) || a.securityId.localeCompare(b.securityId));
}
