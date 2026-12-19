import type { CurrencyCode } from "./currency";
import { toDecimal, type Decimal } from "./decimal";

/**
 * Scenario stress tests and simple exposures (roadmap D2, issue #114, D-029).
 * Pure: applies hypothetical price and currency moves to current holdings.
 * A scenario is "what if", never a forecast.
 */

export interface StressHolding {
  readonly securityId: string;
  /** Country of the security's exchange (ISO 3166, e.g. "AU", "US"). */
  readonly country: string;
  /** Trading currency. */
  readonly currency: CurrencyCode;
  /** "stock", "etf", ... */
  readonly type: string;
  /** Market value in the base currency now. */
  readonly value: Decimal;
}

export interface Scenario {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Local-currency price move per exchange country, as a fraction (-0.2 = 20% fall). Missing countries: `otherMarkets`. */
  readonly markets: Readonly<Record<string, Decimal>>;
  readonly otherMarkets?: Decimal;
  /** Move in each currency's value against the base currency (USD -0.1: a US dollar buys 10% fewer AUD). */
  readonly currencies?: Readonly<Record<string, Decimal>>;
  /** Overrides the market move for single securities. */
  readonly securities?: Readonly<Record<string, Decimal>>;
}

export interface StressedHolding {
  readonly securityId: string;
  readonly before: Decimal;
  readonly after: Decimal;
  readonly change: Decimal;
  readonly priceMove: Decimal;
  readonly currencyMove: Decimal;
}

export interface StressResult {
  readonly scenario: Scenario;
  readonly holdings: readonly StressedHolding[];
  readonly before: Decimal;
  readonly after: Decimal;
  readonly change: Decimal;
  /** change / before; null when nothing is held. */
  readonly changeFraction: Decimal | null;
}

const ZERO = toDecimal(0);
const ONE = toDecimal(1);

/**
 * Value after the scenario: value x (1 + price move) x (1 + currency move).
 * Holdings in the base currency get no currency move. Moves below -100% are refused.
 */
export function stressTest(baseCurrency: CurrencyCode, holdings: readonly StressHolding[], scenario: Scenario): StressResult {
  const rows = holdings.map((h): StressedHolding => {
    const priceMove = scenario.securities?.[h.securityId] ?? scenario.markets[h.country] ?? scenario.otherMarkets ?? ZERO;
    const currencyMove = h.currency === baseCurrency ? ZERO : (scenario.currencies?.[h.currency] ?? ZERO);
    if (priceMove.lessThan(-1) || currencyMove.lessThan(-1)) throw new RangeError(`Scenario ${scenario.id} moves a value below zero`);
    const after = h.value.times(ONE.plus(priceMove)).times(ONE.plus(currencyMove));
    return { securityId: h.securityId, before: h.value, after, change: after.minus(h.value), priceMove, currencyMove };
  });
  const before = rows.reduce((s, r) => s.plus(r.before), ZERO);
  const after = rows.reduce((s, r) => s.plus(r.after), ZERO);
  const change = after.minus(before);
  return { scenario, holdings: rows, before, after, change, changeFraction: before.isZero() ? null : change.div(before) };
}

/**
 * The move in a foreign currency's value (in base currency terms) when the
 * base currency itself moves by `baseMove` against it: 1 / (1 + baseMove) - 1.
 * AUD up 15% -> a US dollar is worth 1/1.15 - 1 = -13.04% in AUD.
 */
export function foreignMoveForBaseMove(baseMove: Decimal): Decimal {
  if (!baseMove.greaterThan(-1)) throw new RangeError("the base currency cannot fall 100% or more");
  return ONE.div(ONE.plus(baseMove)).minus(1);
}

/** Share of the total value per key (country, currency or type), largest first. */
export function exposures(holdings: readonly StressHolding[], key: (h: StressHolding) => string): { key: string; value: Decimal; weight: Decimal }[] {
  const total = holdings.reduce((s, h) => s.plus(h.value), ZERO);
  const sums = new Map<string, Decimal>();
  for (const h of holdings) sums.set(key(h), (sums.get(key(h)) ?? ZERO).plus(h.value));
  return [...sums]
    .map(([k, value]) => ({ key: k, value, weight: total.isZero() ? ZERO : value.div(total) }))
    .sort((a, b) => b.value.comparedTo(a.value) || a.key.localeCompare(b.key));
}

/** Preset scenarios: round, hypothetical moves for comparing holdings, not forecasts. */
export function presetScenarios(foreignCurrencies: readonly string[]): Scenario[] {
  const all = (move: string) => Object.fromEntries(foreignCurrencies.map((c) => [c, foreignMoveForBaseMove(toDecimal(move))]));
  return [
    { id: "market-fall-20", name: "Shares fall 20%", description: "Every share and ETF falls 20% in its own currency.", markets: {}, otherMarkets: toDecimal("-0.2") },
    { id: "market-fall-40", name: "Severe fall of 40%", description: "Every share and ETF falls 40% in its own currency.", markets: {}, otherMarkets: toDecimal("-0.4") },
    { id: "asx-fall-25", name: "Australian shares fall 25%", description: "ASX-listed holdings fall 25%; other markets unchanged.", markets: { AU: toDecimal("-0.25") } },
    { id: "us-fall-25", name: "US shares fall 25%", description: "US-listed holdings fall 25% in US dollars; other markets unchanged.", markets: { US: toDecimal("-0.25") } },
    { id: "aud-up-15", name: "Australian dollar rises 15%", description: "Prices unchanged; the Australian dollar rises 15% against every other currency, so foreign holdings are worth less in AUD.", markets: {}, currencies: all("0.15") },
    { id: "aud-down-15", name: "Australian dollar falls 15%", description: "Prices unchanged; the Australian dollar falls 15% against every other currency, so foreign holdings are worth more in AUD.", markets: {}, currencies: all("-0.15") },
  ];
}
