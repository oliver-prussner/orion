import { daysBetween, isAfter, type PlainDate } from "./dates";
import { Decimal } from "./decimal";
import type { Valuation } from "./returns";
import type { CurrencyCode } from "./currency";
import { LedgerError, type LedgerEvent } from "./ledger";
import type { Money } from "./money";
import type { DailyValue } from "./valuation";

/**
 * Where a portfolio's return came from (performance attribution). Over one
 * period of daily values (`days[0]` is the starting point, as in
 * measurePerformance), each holding's gain in the base currency is split into:
 *
 * - price: the share price move in the holding's own currency, at each day's rate;
 * - currency: what exchange-rate moves added or took away (foreign holdings only),
 *   worked out day by day as yesterday's units x today's price x the change in rate;
 * - dividends: cash dividends received (franking credits are not cash and are left out);
 * - fees: brokerage paid on buys and sells in the period (a cost, so it lowers the gain).
 *
 * gain = price + currency + dividends - fees, exactly, because price is the rest.
 *
 * Returns use the Modified Dietz method so they add up: a holding's
 * contribution is its gain over the whole portfolio's average capital, and the
 * contributions sum to the portfolio's return (close to the time-weighted
 * return when flows are small). Against a benchmark, a holding's selection
 * effect is its gain less what the same money would have made in the benchmark,
 * put in and taken out on the same days at that day's close (D-188), over the
 * portfolio's average capital; selections sum to the excess. Comparing with the
 * benchmark's return over the whole period instead would credit or blame a
 * portfolio for months when most of its money was not invested yet. Pure;
 * amounts in the base currency.
 */

export interface HoldingAttribution {
  readonly securityId: string;
  readonly sector: string;
  readonly gain: Decimal;
  readonly price: Decimal;
  readonly currency: Decimal;
  readonly dividends: Decimal;
  readonly fees: Decimal;
  /** Average capital in the holding over the period (Modified Dietz). */
  readonly averageCapital: Decimal;
  /** Share of the portfolio's average capital. */
  readonly weight: Decimal;
  /** Gain over the portfolio's average capital: the holding's part of the return. */
  readonly contribution: Decimal;
  /** Gain over the holding's own average capital; null when nothing was invested on average. */
  readonly ownReturn: Decimal | null;
}

export interface BenchmarkComparison {
  readonly label: string;
  /** Benchmark return over the same dates; null without prices at both ends. */
  readonly benchmarkReturn: Decimal | null;
  /** False when its dividends are not known, so the return is its price only. */
  readonly withDividends: boolean;
  /** What the benchmark would have gained with the same money on the same days; null when it cannot be compared. */
  readonly sameMoneyGain: Decimal | null;
  /** Portfolio gain less `sameMoneyGain`, over the portfolio's average capital. */
  readonly excess: Decimal | null;
  /** Selection effect per holding (same order as `holdings`) and per sector. */
  readonly selectionByHolding: ReadonlyMap<string, Decimal>;
  readonly selectionBySector: ReadonlyMap<string, Decimal>;
  readonly note: string | null;
}

export interface SectorAttribution {
  readonly sector: string;
  readonly gain: Decimal;
  readonly price: Decimal;
  readonly currency: Decimal;
  readonly dividends: Decimal;
  readonly fees: Decimal;
  readonly weight: Decimal;
  readonly contribution: Decimal;
}

export interface Attribution {
  readonly from: PlainDate;
  readonly to: PlainDate;
  readonly gain: Decimal;
  readonly price: Decimal;
  readonly currency: Decimal;
  readonly dividends: Decimal;
  readonly fees: Decimal;
  readonly averageCapital: Decimal;
  /** Modified Dietz return for the period; null when no capital was invested on average. */
  readonly return: Decimal | null;
  readonly holdings: readonly HoldingAttribution[];
  readonly sectors: readonly SectorAttribution[];
  readonly benchmarks: readonly BenchmarkComparison[];
}

export interface AttributionInput {
  /** Daily values over the period; day 0 is the starting point and its flow is not counted. */
  readonly days: readonly DailyValue[];
  /** Holdings to leave out (e.g. those measurePerformance excluded for stale prices). */
  readonly exclude?: ReadonlySet<string>;
  /** Cash dividends received in the period, per security, in the base currency. */
  readonly dividends: ReadonlyMap<string, Decimal>;
  /** Brokerage paid in the period, per security, in the base currency. */
  readonly fees: ReadonlyMap<string, Decimal>;
  /** Sector per security; others count as "Not set". */
  readonly sectors: ReadonlyMap<string, string>;
  readonly benchmarks: readonly { readonly label: string; readonly closes: readonly Valuation[]; readonly withDividends?: boolean }[];
}

const ZERO = new Decimal(0);
export const NO_SECTOR = "Not set";

/** Last value on or before `date`, at most `maxGap` days earlier. */
function valueOn(closes: readonly Valuation[], date: PlainDate, maxGap = 7): Decimal | null {
  let best: Valuation | null = null;
  for (const c of closes) if (!isAfter(c.date, date) && (!best || isAfter(c.date, best.date))) best = c;
  return best && daysBetween(best.date, date) <= maxGap ? best.value : null;
}

export class AttributionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttributionError";
  }
}

export function attributePerformance(input: AttributionInput): Attribution {
  const days = input.days;
  if (days.length < 2) throw new AttributionError("Attribution needs a starting point and at least one day.");
  const exclude = input.exclude ?? new Set<string>();
  const n = daysBetween(days[0]!.date, days.at(-1)!.date);
  const ids = [...new Set(days.flatMap((d) => [...d.holdings.map((h) => h.securityId), ...(d.securityFlows ? [...d.securityFlows.keys()] : [])]))]
    .filter((id) => !exclude.has(id))
    .sort();

  const holdingOn = (d: DailyValue, id: string) => d.holdings.find((h) => h.securityId === id);
  const mv = (d: DailyValue, id: string): Decimal => {
    const h = holdingOn(d, id);
    if (!h || h.quantity.isZero()) return ZERO;
    if (h.marketValue === null) throw new AttributionError(`No price for a holding on ${d.date}; measure a period with prices for every day.`);
    return h.marketValue;
  };
  /** Base-currency value of one unit of local currency, from the holding itself. */
  const rate = (d: DailyValue, id: string): Decimal | null => {
    const h = holdingOn(d, id);
    if (!h || !h.price || h.quantity.isZero() || h.price.close.isZero() || h.marketValue === null) return null;
    return h.marketValue.dividedBy(h.quantity.times(h.price.close));
  };

  const rows = ids.map((id) => {
    const start = mv(days[0]!, id);
    const end = mv(days.at(-1)!, id);
    let flows = ZERO;
    let weightedFlows = ZERO;
    let currency = ZERO;
    for (let t = 1; t < days.length; t++) {
      const day = days[t]!;
      mv(day, id); // every day needs a price, or the currency split is unreliable
      const flow = day.securityFlows?.get(id) ?? ZERO;
      flows = flows.plus(flow);
      if (n > 0) weightedFlows = weightedFlows.plus(flow.times(daysBetween(day.date, days.at(-1)!.date)).dividedBy(n));
      const before = holdingOn(days[t - 1]!, id);
      const now = holdingOn(day, id);
      const r0 = rate(days[t - 1]!, id);
      const r1 = rate(day, id);
      if (before && now?.price && r0 && r1 && !r0.equals(r1)) currency = currency.plus(before.quantity.times(now.price.close).times(r1.minus(r0)));
    }
    const gain = end.minus(start).minus(flows);
    const dividends = input.dividends.get(id) ?? ZERO;
    const fees = input.fees.get(id) ?? ZERO;
    const price = gain.minus(currency).minus(dividends).plus(fees);
    const averageCapital = start.plus(weightedFlows);
    return { securityId: id, sector: input.sectors.get(id) ?? NO_SECTOR, start, gain, price, currency, dividends, fees, averageCapital };
  });

  const sum = (pick: (r: (typeof rows)[number]) => Decimal) => rows.reduce((s, r) => s.plus(pick(r)), ZERO);
  const capital = sum((r) => r.averageCapital);
  const share = (x: Decimal) => (capital.greaterThan(0) ? x.dividedBy(capital) : ZERO);
  const holdings: HoldingAttribution[] = rows.map(({ start: _start, ...r }) => ({
    ...r,
    weight: share(r.averageCapital),
    contribution: share(r.gain),
    ownReturn: r.averageCapital.greaterThan(0) ? r.gain.dividedBy(r.averageCapital) : null,
  }));
  const portfolioReturn = capital.greaterThan(0) ? sum((r) => r.gain).dividedBy(capital) : null;

  const sectorNames = [...new Set(holdings.map((h) => h.sector))].sort((a, b) => (a === NO_SECTOR ? 1 : b === NO_SECTOR ? -1 : a.localeCompare(b)));
  const sectors: SectorAttribution[] = sectorNames.map((sector) => {
    const hs = holdings.filter((h) => h.sector === sector);
    const s = (pick: (h: HoldingAttribution) => Decimal) => hs.reduce((acc, h) => acc.plus(pick(h)), ZERO);
    return { sector, gain: s((h) => h.gain), price: s((h) => h.price), currency: s((h) => h.currency), dividends: s((h) => h.dividends), fees: s((h) => h.fees), weight: s((h) => h.weight), contribution: s((h) => h.contribution) };
  });

  const from = days[0]!.date;
  const to = days.at(-1)!.date;
  const benchmarks: BenchmarkComparison[] = input.benchmarks.map((b) => {
    const none = (note: string): BenchmarkComparison => ({ label: b.label, withDividends: b.withDividends ?? false, benchmarkReturn: null, sameMoneyGain: null, excess: null, selectionByHolding: new Map(), selectionBySector: new Map(), note });
    const a = valueOn(b.closes, from);
    const z = valueOn(b.closes, to);
    if (!a || !z || a.isZero()) return none(`No ${b.label} price within a week of ${!a ? from : to}.`);
    if (portfolioReturn === null) return none("Nothing was invested on average, so there is no return to compare.");
    /** What one dollar put into the benchmark at the close of each day with a flow has gained by the end. */
    const growth = new Map<PlainDate, Decimal>();
    for (const day of days.slice(1)) {
      if (!day.securityFlows || ![...day.securityFlows].some(([id, flow]) => !exclude.has(id) && !flow.isZero())) continue;
      const v = valueOn(b.closes, day.date);
      if (!v || v.isZero()) return none(`No ${b.label} price within a week of ${day.date}.`);
      growth.set(day.date, z.dividedBy(v).minus(1));
    }
    const r = z.dividedBy(a).minus(1);
    const gains = new Map(rows.map((h) => [h.securityId, days.slice(1).reduce((s, day) => s.plus((day.securityFlows?.get(h.securityId) ?? ZERO).times(growth.get(day.date) ?? ZERO)), h.start.times(r))]));
    const selection = (h: HoldingAttribution) => share(h.gain.minus(gains.get(h.securityId)!));
    const sameMoneyGain = [...gains.values()].reduce((s, g) => s.plus(g), ZERO);
    return {
      label: b.label,
      withDividends: b.withDividends ?? false,
      benchmarkReturn: r,
      sameMoneyGain,
      excess: share(sum((x) => x.gain).minus(sameMoneyGain)),
      selectionByHolding: new Map(holdings.map((h) => [h.securityId, selection(h)])),
      selectionBySector: new Map(sectors.map((s) => [s.sector, holdings.filter((h) => h.sector === s.sector).reduce((acc, h) => acc.plus(selection(h)), ZERO)])),
      note: null,
    };
  });

  return {
    from,
    to,
    gain: sum((r) => r.gain),
    price: sum((r) => r.price),
    currency: sum((r) => r.currency),
    dividends: sum((r) => r.dividends),
    fees: sum((r) => r.fees),
    averageCapital: capital,
    return: portfolioReturn,
    holdings,
    sectors,
    benchmarks,
  };
}

/**
 * Cash dividends (after withholding tax) and brokerage or security fees per
 * security, in the base currency, for events dated after `from` and up to `to`
 * (dividends by ex-date when known, as their flows are). The inputs
 * attributePerformance needs, worked out the same way as the daily flows.
 */
export function dividendsAndFees(
  baseCurrency: CurrencyCode,
  events: readonly LedgerEvent[],
  from: PlainDate,
  to: PlainDate,
): { dividends: Map<string, Decimal>; fees: Map<string, Decimal> } {
  const dividends = new Map<string, Decimal>();
  const fees = new Map<string, Decimal>();
  const toBase = (event: LedgerEvent, m: Money): Decimal => {
    if (m.currency === baseCurrency) return m.amount;
    if (!event.fxRate) throw new LedgerError(event.id, `${m.currency} amount needs an exchange rate to ${baseCurrency}`);
    return m.amount.times(event.fxRate);
  };
  const add = (map: Map<string, Decimal>, id: string, amount: Decimal) => map.set(id, (map.get(id) ?? ZERO).plus(amount));
  const inPeriod = (date: PlainDate) => isAfter(date, from) && !isAfter(date, to);
  for (const e of events) {
    if ((e.type === "buy" || e.type === "sell") && inPeriod(e.date)) add(fees, e.securityId, toBase(e, e.fees));
    else if (e.type === "fee" && e.securityId && inPeriod(e.date)) add(fees, e.securityId, toBase(e, e.amount));
    else if (e.type === "dividend" && inPeriod(e.exDate ?? e.date)) {
      add(dividends, e.securityId, toBase(e, e.amount).minus(e.withholdingTax ? toBase(e, e.withholdingTax) : ZERO));
    }
  }
  return { dividends, fees };
}
