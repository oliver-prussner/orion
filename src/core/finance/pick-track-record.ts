import { addMonths, compareDates, daysBetween, type PlainDate } from "./dates";
import { realisedValuePerShare } from "./calibration";
import { toDecimal, type Decimal } from "./decimal";
import { dividendsKnown, type ReadWindow } from "./total-return";

/**
 * Track record of Orion's weekly picks (accountability for the Dashboard and
 * briefing). Each recorded pick is measured after 3, 6 and 12 months: its total
 * return (price, splits and cash dividends, not reinvested, no franking) from
 * the close it was picked at, against the same measure for a benchmark over the
 * same dates. A pick "hits" when it beat the benchmark. Pure: closes and
 * corporate actions come in; nothing is guessed when a price is missing.
 */

export const PICK_HORIZONS_MONTHS = [3, 6, 12] as const;
export type PickHorizon = (typeof PICK_HORIZONS_MONTHS)[number];

/** A close used must be no more than this many days before the date it stands for. */
export const PICK_PRICE_WINDOW_DAYS = 10;

export interface RecordedPick {
  readonly id: string;
  readonly securityId: string;
  readonly code: string;
  readonly weekOf: PlainDate;
  /** The close the pick was made at. */
  readonly entryDate: PlainDate;
  readonly entryPrice: Decimal;
  readonly currency: string;
  readonly benchmarkSecurityId: string | null;
  readonly benchmarkLabel: string | null;
  readonly topReason: string;
  readonly bearCase: string | null;
  readonly provenWrongIf: string | null;
}

export interface PriceClose {
  readonly date: PlainDate;
  readonly close: Decimal;
  readonly currency: string;
}

export interface PickPriceFacts {
  /** Closes per security, any order. */
  readonly closes: ReadonlyMap<string, readonly PriceClose[]>;
  readonly splits: ReadonlyMap<string, readonly { exDate: PlainDate; from: Decimal; to: Decimal }[]>;
  readonly dividends: ReadonlyMap<string, readonly { exDate: PlainDate; amount: Decimal; currency: string }[]>;
  /** The days each security's dividends were read for. */
  readonly read: ReadonlyMap<string, ReadWindow>;
}

export type PickOutcome =
  | { readonly status: "pending"; readonly due: PlainDate }
  | { readonly status: "no_price"; readonly due: PlainDate }
  | {
      readonly status: "done";
      readonly due: PlainDate;
      readonly exitDate: PlainDate;
      readonly pickReturn: Decimal;
      /** Null when the benchmark has no close near either date. */
      readonly benchmarkReturn: Decimal | null;
      readonly excess: Decimal | null;
    };

/** The last close on or before `date`, if it is within the price window. */
export function closeNear(closes: readonly PriceClose[] | undefined, date: PlainDate): PriceClose | null {
  let best: PriceClose | null = null;
  for (const c of closes ?? []) {
    if (compareDates(c.date, date) > 0) continue;
    if (!best || compareDates(c.date, best.date) > 0) best = c;
  }
  return best && daysBetween(best.date, date) <= PICK_PRICE_WINDOW_DAYS ? best : null;
}

/** Total return of one share held from `start` (a close) to the close near `end`, in the start close's currency. */
function totalReturn(securityId: string, start: PriceClose, end: PlainDate, facts: PickPriceFacts, withDividends: boolean): { exitDate: PlainDate; value: Decimal } | null {
  const exit = closeNear(facts.closes.get(securityId), end);
  if (!exit || exit.currency !== start.currency || compareDates(exit.date, start.date) < 0 || !start.close.greaterThan(0)) return null;
  const dividends = (withDividends ? (facts.dividends.get(securityId) ?? []) : []).filter((d) => d.currency === start.currency);
  const realised = realisedValuePerShare(exit.close, start.date, exit.date, facts.splits.get(securityId) ?? [], dividends);
  return { exitDate: exit.date, value: realised.total.dividedBy(start.close).minus(1) };
}

export function pickOutcome(pick: RecordedPick, months: number, today: PlainDate, facts: PickPriceFacts): PickOutcome {
  const due = addMonths(pick.entryDate, months);
  if (compareDates(due, today) > 0) return { status: "pending", due };
  // Dividends count on both sides or on neither (D-122): on one side only, they would decide who won.
  const known = (id: string) => dividendsKnown(facts.read.get(id), pick.entryDate, due);
  const withDividends = known(pick.securityId) && (!pick.benchmarkSecurityId || known(pick.benchmarkSecurityId));
  const own = totalReturn(pick.securityId, { date: pick.entryDate, close: pick.entryPrice, currency: pick.currency }, due, facts, withDividends);
  if (!own) return { status: "no_price", due };
  let benchmarkReturn: Decimal | null = null;
  if (pick.benchmarkSecurityId) {
    const start = closeNear(facts.closes.get(pick.benchmarkSecurityId), pick.entryDate);
    benchmarkReturn = start ? (totalReturn(pick.benchmarkSecurityId, start, due, facts, withDividends)?.value ?? null) : null;
  }
  return {
    status: "done",
    due,
    exitDate: own.exitDate,
    pickReturn: own.value,
    benchmarkReturn,
    excess: benchmarkReturn ? own.value.minus(benchmarkReturn) : null,
  };
}

export interface HorizonRecord {
  readonly months: PickHorizon;
  /** Picks measured at this horizon. */
  readonly measured: number;
  /** Measured picks with a benchmark return to compare. */
  readonly compared: number;
  /** Compared picks that beat their benchmark. */
  readonly hits: number;
  readonly hitRate: Decimal | null;
  readonly averageReturn: Decimal | null;
  /** Averages over compared picks only. */
  readonly averageBenchmarkReturn: Decimal | null;
  readonly averageExcess: Decimal | null;
  readonly pending: number;
  /** Due, but no close near the date yet. */
  readonly missingPrice: number;
}

export interface PickMiss {
  readonly pick: RecordedPick;
  readonly months: PickHorizon;
  readonly pickReturn: Decimal;
  readonly benchmarkReturn: Decimal | null;
  readonly excess: Decimal | null;
}

export interface PicksTrackRecord {
  readonly picks: number;
  readonly horizons: readonly HorizonRecord[];
  /** Picks whose longest measured horizon lost to the benchmark (or lost money with no benchmark), worst first. */
  readonly misses: readonly PickMiss[];
}

const average = (values: readonly Decimal[]): Decimal | null =>
  values.length === 0 ? null : values.reduce((s, v) => s.plus(v), toDecimal(0)).dividedBy(values.length);

export function picksTrackRecord(picks: readonly RecordedPick[], today: PlainDate, facts: PickPriceFacts): PicksTrackRecord {
  const outcomes = picks.map((pick) => ({ pick, byHorizon: PICK_HORIZONS_MONTHS.map((m) => [m, pickOutcome(pick, m, today, facts)] as const) }));
  const horizons = PICK_HORIZONS_MONTHS.map((months): HorizonRecord => {
    const at = outcomes.map((o) => o.byHorizon.find(([m]) => m === months)![1]);
    const done = at.flatMap((o) => (o.status === "done" ? [o] : []));
    const compared = done.flatMap((o) => (o.benchmarkReturn && o.excess ? [{ benchmark: o.benchmarkReturn, excess: o.excess }] : []));
    const hits = compared.filter((c) => c.excess.greaterThan(0)).length;
    return {
      months,
      measured: done.length,
      compared: compared.length,
      hits,
      hitRate: compared.length === 0 ? null : toDecimal(hits).dividedBy(compared.length),
      averageReturn: average(done.map((o) => o.pickReturn)),
      averageBenchmarkReturn: average(compared.map((c) => c.benchmark)),
      averageExcess: average(compared.map((c) => c.excess)),
      pending: at.filter((o) => o.status === "pending").length,
      missingPrice: at.filter((o) => o.status === "no_price").length,
    };
  });
  const misses: PickMiss[] = [];
  for (const { pick, byHorizon } of outcomes) {
    const longest = [...byHorizon].reverse().find(([, o]) => o.status === "done");
    if (!longest || longest[1].status !== "done") continue;
    const o = longest[1];
    const missed = o.excess ? o.excess.lessThan(0) : o.pickReturn.lessThan(0);
    if (missed) misses.push({ pick, months: longest[0], pickReturn: o.pickReturn, benchmarkReturn: o.benchmarkReturn, excess: o.excess });
  }
  misses.sort((a, b) => (a.excess ?? a.pickReturn).comparedTo(b.excess ?? b.pickReturn));
  return { picks: picks.length, horizons, misses };
}
