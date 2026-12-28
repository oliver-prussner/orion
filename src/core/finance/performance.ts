import { daysBetween, type PlainDate } from "./dates";
import { Decimal } from "./decimal";
import { annualise, growthSeries, ReturnError, timeWeightedReturn, xirr, type DatedCashFlow, type DatedReturn, type ExternalFlow, type Valuation } from "./returns";
import { MIN_RETURNS_FOR_RISK, riskSummary, RiskError, type RiskSummary } from "./risk";
import type { DailyValue, HoldingValue } from "./valuation";

/**
 * Portfolio performance over a period (B4, issues #35, #36), from daily values.
 * `days[0]` is the starting point (the close before the period); its own flow is
 * not part of the period. Flows follow D-023: money into the holdings is
 * positive, money out (sales, dividends) negative.
 *
 * Returns are only worked out when every day has a price for every holding
 * that is counted. A missing price is never filled with cost or zero, because
 * that would invent a gain or loss. A holding with no usable price on the last
 * day (suspended, delisted, no exchange rate) is left out of the whole period,
 * with any holding a takeover or demerger links to it, and named in `excluded`
 * (issue #246), so one stale price does not blank every return.
 */

/** Below this many days a yearly rate is meaningless (a 1% week is 68% a year). */
export const MIN_DAYS_TO_ANNUALISE = 365;
/** XIRR is shown from this many days; it is a yearly rate by construction. */
export const MIN_DAYS_FOR_XIRR = 90;

export interface PerformanceResult {
  readonly from: PlainDate;
  readonly to: PlainDate;
  readonly days: number;
  readonly startValue: Decimal;
  readonly endValue: Decimal;
  /** Money put into the holdings less money taken out (sales after costs, dividends) during the period. */
  readonly netFlows: Decimal;
  /** endValue - startValue - netFlows: price moves plus dividends received, after costs. */
  readonly gain: Decimal;
  /** Time-weighted return for the whole period. */
  readonly timeWeighted: Decimal;
  /** Growth of 1 on each day from `from` to `to`; the last day is 1 + `timeWeighted`. */
  readonly growth: readonly DatedReturn[];
  /** Time-weighted return as a yearly rate; null for periods under a year. */
  readonly timeWeightedAnnualised: Decimal | null;
  /** Money-weighted yearly return; null for short periods or when no rate exists. */
  readonly moneyWeighted: Decimal | null;
  /** Volatility and maximum drawdown (D2); null with under about a month of trading days. */
  readonly risk: RiskSummary | null;
  /** True when the period was shortened to start after the last day without full prices. */
  readonly shortened: boolean;
  /** Holdings left out of every figure, with the reason. */
  readonly excluded: readonly ExcludedHolding[];
  /** Why each figure that is null is null. */
  readonly notes: PerformanceNotes;
}

export interface ExcludedHolding {
  readonly securityId: string;
  readonly reason: "stale_price" | "no_price" | "no_fx_rate" | "linked";
  /** Last close used for it in the period, if any. */
  readonly lastPriceOn: PlainDate | null;
  /** Plain-language reason, e.g. "No price since 2026-03-02". */
  readonly detail: string;
}

export interface PerformanceNotes {
  readonly timeWeightedAnnualised: string | null;
  readonly moneyWeighted: string | null;
  readonly risk: string | null;
  readonly relative: string | null;
}

export type PerformanceOutcome =
  | { readonly status: "ok"; readonly result: PerformanceResult }
  | { readonly status: "no_holdings" }
  | { readonly status: "missing_prices"; readonly firstMissingOn: PlainDate; readonly securityIds: readonly string[] };

export interface MeasureOptions {
  /**
   * When some early days lack prices (for example history older than the price
   * provider keeps), measure from the last such day instead of refusing. That day
   * must have a value to start from, so the start is the first fully priced day
   * after the gap. The result says it was shortened.
   */
  readonly startAfterGaps?: boolean;
  /** Closing prices of the account's benchmark, for beta and tracking error. */
  readonly benchmarkCloses?: readonly Valuation[];
  /** Securities joined by a takeover or demerger (see `linkedSecurities`): left out together. */
  readonly linked?: ReadonlyMap<string, ReadonlySet<string>>;
}

/** Leaves the holdings with no usable price on the last day out of every day. */
function excludeUnpriced(period: DailyValue[], linked: ReadonlyMap<string, ReadonlySet<string>>): { period: DailyValue[]; excluded: ExcludedHolding[] } {
  const last = period.at(-1)!;
  const stale = new Set(last.missingPrices);
  if (stale.size === 0 || period.some((d) => d.securityFlows === undefined)) return { period, excluded: [] };
  const left = new Set(stale);
  const queue = [...stale];
  while (queue.length > 0) {
    for (const other of linked.get(queue.pop()!) ?? []) {
      if (left.has(other)) continue;
      left.add(other);
      queue.push(other);
    }
  }
  const lastPriceOn = (id: string): PlainDate | null => {
    for (let i = period.length - 1; i >= 0; i--) {
      const h = period[i]!.holdings.find((x) => x.securityId === id);
      if (h?.price) return h.price.date;
    }
    return null;
  };
  const excluded = [...left].sort().map((securityId): ExcludedHolding => {
    const priceOn = lastPriceOn(securityId);
    const now: HoldingValue | undefined = last.holdings.find((h) => h.securityId === securityId);
    if (!stale.has(securityId)) return { securityId, reason: "linked", lastPriceOn: priceOn, detail: "Linked by a takeover or demerger to a holding left out." };
    if (now?.price) return { securityId, reason: "no_fx_rate", lastPriceOn: priceOn, detail: `No exchange rate for ${now.price.currency} on ${last.date}.` };
    return priceOn
      ? { securityId, reason: "stale_price", lastPriceOn: priceOn, detail: `No price since ${priceOn}.` }
      : { securityId, reason: "no_price", lastPriceOn: null, detail: "No price stored for the period." };
  });
  const ZERO = new Decimal(0);
  return {
    excluded,
    period: period.map((d) => {
      const holdings = d.holdings.filter((h) => !left.has(h.securityId));
      const missingPrices = d.missingPrices.filter((id) => !left.has(id));
      const removedFlow = [...left].reduce((sum, id) => sum.plus(d.securityFlows!.get(id) ?? ZERO), ZERO);
      return {
        ...d,
        holdings,
        missingPrices,
        value: missingPrices.length > 0 ? null : holdings.reduce((sum, h) => sum.plus(h.marketValue!), ZERO),
        costBase: holdings.reduce((sum, h) => sum.plus(h.costBase), ZERO),
        flow: d.flow.minus(removedFlow),
        securityFlows: new Map([...d.securityFlows!].filter(([id]) => !left.has(id))),
      };
    }),
  };
}

export function measurePerformance(days: readonly DailyValue[], options: MeasureOptions = {}): PerformanceOutcome {
  // Skip leading days with nothing held and nothing moving (before the first purchase).
  let start = 0;
  while (start + 1 < days.length && days[start]!.holdings.length === 0 && days[start + 1]!.holdings.length === 0 && days[start + 1]!.flow.isZero()) {
    start++;
  }
  let period = days.slice(start);
  if (period.length < 2 || period.every((d) => d.holdings.length === 0)) return { status: "no_holdings" };

  const staleOnLastDay = period.at(-1)!.missingPrices;
  const cleaned = excludeUnpriced(period, options.linked ?? new Map());
  period = cleaned.period;
  const excluded = cleaned.excluded;
  if (excluded.length > 0 && period.every((d) => d.holdings.length === 0)) {
    // Nothing left with a price: say which holdings lack one.
    const firstMissing = days.slice(start).find((d) => d.missingPrices.length > 0)!;
    return { status: "missing_prices", firstMissingOn: firstMissing.date, securityIds: [...new Set([...staleOnLastDay, ...excluded.map((e) => e.securityId)])] };
  }

  let shortened = false;
  if (options.startAfterGaps) {
    const lastGap = period.findLastIndex((d) => d.value === null);
    if (lastGap >= 0 && period.length - (lastGap + 1) >= 2) {
      period.splice(0, lastGap + 1);
      shortened = true;
    }
  }
  const missing = period.filter((d) => d.value === null);
  if (missing.length > 0) {
    return {
      status: "missing_prices",
      firstMissingOn: missing[0]!.date,
      securityIds: [...new Set(missing.flatMap((d) => d.missingPrices))],
    };
  }

  const valuations: Valuation[] = period.map((d) => ({ date: d.date, value: d.value! }));
  const flows: ExternalFlow[] = period.slice(1).filter((d) => !d.flow.isZero()).map((d) => ({ date: d.date, amount: d.flow }));
  const first = period[0]!;
  const last = period.at(-1)!;
  const startValue = first.value!;
  const endValue = last.value!;
  const netFlows = flows.reduce((sum, f) => sum.plus(f.amount), new Decimal(0));
  const days_ = daysBetween(first.date, last.date);

  const timeWeighted = timeWeightedReturn(valuations, flows);

  let moneyWeighted: Decimal | null = null;
  let moneyWeightedNote: string | null = days_ >= MIN_DAYS_FOR_XIRR ? null : `Needs ${MIN_DAYS_FOR_XIRR} days of history; this period has ${days_}.`;
  if (days_ >= MIN_DAYS_FOR_XIRR) {
    const cash: DatedCashFlow[] = [
      ...(startValue.isZero() ? [] : [{ date: first.date, amount: startValue.negated() }]),
      ...flows.map((f) => ({ date: f.date, amount: f.amount.negated() })),
      { date: last.date, amount: endValue },
    ];
    try {
      moneyWeighted = xirr(cash);
    } catch (error) {
      if (!(error instanceof ReturnError)) throw error;
      moneyWeightedNote = error.message;
    }
  }

  let risk: RiskSummary | null = null;
  let riskNote: string | null = null;
  try {
    risk = riskSummary(valuations, flows, { benchmarkCloses: options.benchmarkCloses });
    if (!risk) riskNote = `Needs ${MIN_RETURNS_FOR_RISK} trading-day returns (about a month of prices).`;
  } catch (error) {
    if (!(error instanceof RiskError || error instanceof ReturnError)) throw error;
    riskNote = error.message;
  }
  const relativeNote = !options.benchmarkCloses ? null : risk ? risk.relativeNote : (riskNote ?? null);

  return {
    status: "ok",
    result: {
      from: first.date,
      to: last.date,
      days: days_,
      startValue,
      endValue,
      netFlows,
      gain: endValue.minus(startValue).minus(netFlows),
      timeWeighted,
      growth: growthSeries(valuations, flows),
      timeWeightedAnnualised: days_ >= MIN_DAYS_TO_ANNUALISE ? annualise(timeWeighted, days_) : null,
      moneyWeighted,
      risk,
      shortened,
      excluded,
      notes: {
        timeWeightedAnnualised: days_ >= MIN_DAYS_TO_ANNUALISE ? null : `A yearly rate needs ${MIN_DAYS_TO_ANNUALISE} days; this period has ${days_}.`,
        moneyWeighted: moneyWeighted ? null : moneyWeightedNote,
        risk: riskNote,
        relative: relativeNote,
      },
    },
  };
}
