import { allocationBy, type AllocationRow } from "./allocation";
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
  /** GICS sector name, when recorded. */
  readonly sector?: string | null;
  /** Factors the holding is linked to, e.g. "commodity:gold" or "interest_rates" (from research links). */
  readonly factors?: readonly string[];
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
  /** Price move per sector name; replaces the market move for holdings in that sector. */
  readonly sectors?: Readonly<Record<string, Decimal>>;
  /** Price move per factor; replaces the sector and market move for holdings linked to it. */
  readonly factors?: Readonly<Record<string, Decimal>>;
  /** Overrides every other move for single securities. */
  readonly securities?: Readonly<Record<string, Decimal>>;
  /** The simplifying assumption behind the moves, shown with the result. */
  readonly assumption?: string;
}

/** Which part of a scenario set a holding's price move. */
export type MoveSource = "security" | "factor" | "sector" | "market" | "other" | "none";

export interface StressedHolding {
  readonly securityId: string;
  readonly before: Decimal;
  readonly after: Decimal;
  readonly change: Decimal;
  readonly priceMove: Decimal;
  readonly currencyMove: Decimal;
  readonly moveSource: MoveSource;
  /** The factor, sector or country whose move applied; null for a security override or no move. */
  readonly moveKey: string | null;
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
 * The most specific move that applies to a holding: its own override, then a
 * linked factor (the largest move when several are linked), then its sector,
 * then its market, then `otherMarkets`.
 */
function priceMoveFor(h: StressHolding, scenario: Scenario): { move: Decimal; source: MoveSource; key: string | null } {
  const own = scenario.securities?.[h.securityId];
  if (own) return { move: own, source: "security", key: null };
  let factor: { move: Decimal; key: string } | null = null;
  for (const f of [...(h.factors ?? [])].sort()) {
    const move = scenario.factors?.[f];
    if (move && (!factor || move.abs().greaterThan(factor.move.abs()))) factor = { move, key: f };
  }
  if (factor) return { move: factor.move, source: "factor", key: factor.key };
  const sector = h.sector ? scenario.sectors?.[h.sector] : undefined;
  if (sector && h.sector) return { move: sector, source: "sector", key: h.sector };
  const market = scenario.markets[h.country];
  if (market) return { move: market, source: "market", key: h.country };
  if (scenario.otherMarkets) return { move: scenario.otherMarkets, source: "other", key: null };
  return { move: ZERO, source: "none", key: null };
}

/**
 * Value after the scenario: value x (1 + price move) x (1 + currency move).
 * Holdings in the base currency get no currency move. Moves below -100% are refused.
 */
export function stressTest(baseCurrency: CurrencyCode, holdings: readonly StressHolding[], scenario: Scenario): StressResult {
  const rows = holdings.map((h): StressedHolding => {
    const { move: priceMove, source: moveSource, key: moveKey } = priceMoveFor(h, scenario);
    const currencyMove = h.currency === baseCurrency ? ZERO : (scenario.currencies?.[h.currency] ?? ZERO);
    if (priceMove.lessThan(-1) || currencyMove.lessThan(-1)) throw new RangeError(`Scenario ${scenario.id} moves a value below zero`);
    const after = h.value.times(ONE.plus(priceMove)).times(ONE.plus(currencyMove));
    return { securityId: h.securityId, before: h.value, after, change: after.minus(h.value), priceMove, currencyMove, moveSource, moveKey };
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

export interface StressDriver {
  readonly securityId: string;
  readonly change: Decimal;
  /** This holding's part of the scenario's total change (0.5 = half of it). */
  readonly shareOfChange: Decimal;
}

/**
 * The holdings that drive a scenario's result: those moving the same way as the
 * total, largest first, at most `limit`. Empty when the total does not change.
 */
export function stressDrivers(result: StressResult, limit = 3): StressDriver[] {
  if (result.change.isZero()) return [];
  const down = result.change.isNegative();
  return result.holdings
    .filter((h) => (down ? h.change.isNegative() : h.change.isPositive()) && !h.change.isZero())
    .sort((a, b) => b.change.abs().comparedTo(a.change.abs()) || a.securityId.localeCompare(b.securityId))
    .slice(0, limit)
    .map((h) => ({ securityId: h.securityId, change: h.change, shareOfChange: h.change.div(result.change) }));
}

/** The scenario with the largest fall; null when none of them lowers the value. */
export function worstScenario(results: readonly StressResult[]): StressResult | null {
  let worst: StressResult | null = null;
  for (const r of results) if (r.change.isNegative() && (!worst || r.change.lessThan(worst.change))) worst = r;
  return worst;
}

/** Factor ids used by the preset scenarios; research links set them on holdings. */
export const GOLD_FACTOR = "commodity:gold";
export const RATES_FACTOR = "interest_rates";

/** Share of the total value per key (country, currency or type), largest first. */
export function exposures(holdings: readonly StressHolding[], key: (h: StressHolding) => string): AllocationRow[] {
  return allocationBy(holdings, key);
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
    {
      id: "gold-fall-25",
      name: "Gold falls 25%",
      description: "Holdings linked to gold in their research fall 25%; everything else unchanged.",
      markets: {},
      factors: { [GOLD_FACTOR]: toDecimal("-0.25") },
      assumption: "Linked holdings are assumed to fall as much as gold. Gold miners often fall more, because their costs stay while revenue drops.",
    },
    {
      id: "rates-up-1",
      name: "Interest rates rise 1 point",
      description: "Real estate and utility holdings, and holdings linked to interest rates in their research, fall 10%; everything else unchanged.",
      markets: {},
      sectors: { "Real Estate": toDecimal("-0.1"), Utilities: toDecimal("-0.1") },
      factors: { [RATES_FACTOR]: toDecimal("-0.1") },
      assumption: "A round 10% fall for rate-sensitive holdings is Orion's assumption, not a measured sensitivity. Other shares often fall too when rates rise.",
    },
  ];
}
