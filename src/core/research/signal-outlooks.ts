import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { pricesRepository } from "@/core/db/repositories/prices";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { universeRepository } from "@/core/db/repositories/universe";
import { signalOutlooksRepository, type SignalWithoutOutlook, type StoredSignalOutlook } from "@/core/db/repositories/signal-outlooks";
import { signalReviewsRepository, type SignalReview } from "@/core/db/repositories/signal-reviews";
import type * as schema from "@/core/db/schema";
import {
  addDays,
  ASSUMED_VOLATILITY,
  boundedVolatility,
  closeReturns,
  compareDates,
  dateInTimeZone,
  daysBetween,
  MIN_RESULTS_TO_JUDGE,
  MIN_RESULTS_TO_LEARN,
  outlookEstimates,
  outlookResult,
  signalTrackRecord,
  toDecimal,
  TRADING_DAYS_PER_YEAR,
  volatility,
  type Decimal,
  type OutlookEstimate,
  type OutlookHorizon,
  type OutlookResult,
  type OwnResults,
  type PlainDate,
  type SignalKindRecord,
} from "@/core/finance";
import { PICK_BENCHMARKS } from "./picks";
import { loadPriceFacts } from "./price-facts";
import { sizeBand, type SizeBand } from "./signal-backtest";
import { BACKTEST_PERIOD, testedEffect, testedSummary } from "./signal-backtest-results";
import { SIGNAL_EFFECTS } from "./signal-effects";
import { needsReview, signalLessons, type SignalLesson } from "./signal-reviews";
import { SIGNAL_LABELS, type SignalKind } from "./signals";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** Changes with the rules or studies behind an estimate, so records of different methods can be told apart. */
export const OUTLOOK_METHOD = "outlook.v2";
/** Daily returns needed to measure a share's own volatility. */
export const MIN_RETURNS_FOR_OUTLOOK = 60;
/** A signal waits this many days for a price history before the assumed volatility is used. */
export const WAIT_FOR_PRICES_DAYS = 5;
const HISTORY_DAYS = 365;

const recordKey = (kind: string, direction: string) => `${kind}|${direction}`;

/** Orion's settled results per kind and direction, as known today. */
function ownResults(records: readonly SignalKindRecord[]): Map<string, Map<OutlookHorizon, OwnResults>> {
  const out = new Map<string, Map<OutlookHorizon, OwnResults>>();
  for (const r of records) {
    const key = recordKey(r.kind, r.direction);
    const byMonths = out.get(key) ?? new Map<OutlookHorizon, OwnResults>();
    byMonths.set(r.months, { measured: r.measured, averageExcess: r.averageExcess });
    out.set(key, byMonths);
  }
  return out;
}

/** The monthly figures hold share counts as filed, some in thousands or millions (D-149); fewer shares than this is most likely one of those. */
const FEWEST_SHARES = 1_000_000;

/**
 * How big each US company with a waiting signal is: the diluted shares of its
 * last annual report, after any split since, at its last stored close. A
 * company without both is left out: its size is not guessed.
 */
async function companySizes(db: Database, waiting: readonly SignalWithoutOutlook[], day: PlainDate): Promise<Map<string, SizeBand>> {
  const us = waiting.filter((w) => w.exchangeCode === "NASDAQ" || w.exchangeCode === "NYSE");
  if (us.length === 0) return new Map();
  // SEC writes class shares with a dash (BRK-B).
  const secTicker = (ticker: string) => ticker.replaceAll(".", "-");
  const [shares, facts] = await Promise.all([
    universeRepository(db).latestDilutedShares([...new Set(us.map((w) => secTicker(w.ticker)))]),
    loadPriceFacts(db, [...new Set(us.map((w) => w.securityId))], addDays(day, -30), day),
  ]);
  const out = new Map<string, SizeBand>();
  for (const w of us) {
    const count = shares.get(secTicker(w.ticker));
    const last = [...(facts.closes.get(w.securityId) ?? [])].sort((a, b) => compareDates(b.date, a.date))[0];
    if (!count || count.value.lessThan(FEWEST_SHARES) || !last || last.currency !== "USD") continue;
    const splits = (facts.splits.get(w.securityId) ?? []).filter((s) => compareDates(s.exDate, count.periodEnd) > 0 && compareDates(s.exDate, last.date) <= 0);
    const now = splits.reduce((n, s) => n.times(s.to).dividedBy(s.from), count.value);
    out.set(w.securityId, sizeBand(now.times(last.close)));
  }
  return out;
}

/**
 * Writes the outcome estimate of every signal that has none (D-054): the
 * average of Orion's own test on past data for companies of that size (D-059),
 * or else the published effect after its cut, moved by Orion's own settled results, inside
 * a range set by the share's own volatility. A signal on a share with no price
 * history waits a few days for one. No provider calls.
 */
export async function recordSignalOutlooks(db: Database, userId: string, day: PlainDate): Promise<{ recorded: number; waiting: number }> {
  const repo = signalOutlooksRepository(db, userId);
  const waiting = await repo.waiting();
  if (waiting.length === 0) return { recorded: 0, waiting: 0 };
  const ids = [...new Set(waiting.map((w) => w.securityId))];
  const [closes, track, sizes] = await Promise.all([
    pricesRepository(db).closesBetween(ids, addDays(day, -HISTORY_DAYS), day),
    loadSignalTrackRecord(db, userId, day),
    companySizes(db, waiting, day),
  ]);
  const own = ownResults(track.records);
  const master = securityMasterRepository(db);
  const benchmarks = new Map<string, { id: string; label: string }>();
  let recorded = 0;
  let held = 0;
  for (const w of waiting) {
    const effect = SIGNAL_EFFECTS[w.kind as SignalKind];
    if (!effect) continue;
    const history = closes.filter((c) => c.securityId === w.securityId);
    const returns = [...closeReturns(history)].map(([date, value]) => ({ date, value }));
    const enough = returns.length >= MIN_RETURNS_FOR_OUTLOOK;
    if (!enough && daysBetween(dateInTimeZone(w.recordedAt, "Australia/Sydney"), day) < WAIT_FOR_PRICES_DAYS) {
      held += 1;
      continue;
    }
    const measured = enough ? volatility(returns, TRADING_DAYS_PER_YEAR) : null;
    const usable = measured?.greaterThan(0) ? measured : null;
    const vol = usable ? boundedVolatility(usable) : toDecimal(ASSUMED_VOLATILITY);
    const b = PICK_BENCHMARKS[w.exchangeCode];
    if (b && !benchmarks.has(w.exchangeCode)) {
      const row = await master.ensure({ exchangeCode: b.exchangeCode, ticker: b.ticker, name: b.name, type: "etf", currency: b.currency }, userId, "Benchmark for Orion's signals");
      benchmarks.set(w.exchangeCode, { id: row.id, label: b.label });
    }
    const benchmark = benchmarks.get(w.exchangeCode) ?? null;
    const results = own.get(recordKey(w.kind, w.direction)) ?? new Map<OutlookHorizon, OwnResults>();
    const size = sizes.get(w.securityId);
    const tested = size ? testedEffect(w.kind as SignalKind, size) : null;
    const saved = await repo.record({
      signalId: w.signalId,
      method: OUTLOOK_METHOD,
      madeOn: day,
      volatility: vol,
      volatilityBasis: usable ? "own_prices" : "assumed",
      estimates: tested ? outlookEstimates(tested, vol, results, "1") : outlookEstimates(effect.excess, vol, results),
      basis: {
        finding: effect.finding,
        caution: effect.caution,
        source: effect.source,
        ownResults: [...results].flatMap(([months, r]) => (r.averageExcess && r.measured >= MIN_RESULTS_TO_LEARN ? [{ months, measured: r.measured, averageExcess: r.averageExcess.toFixed(4) }] : [])),
        ...(tested && size ? { backtest: { summary: testedSummary(w.kind as SignalKind, size) ?? "", period: BACKTEST_PERIOD } } : {}),
      },
      benchmarkSecurityId: benchmark?.id ?? null,
      benchmarkLabel: benchmark?.label ?? null,
    });
    if (saved) recorded += 1;
  }
  return { recorded, waiting: held };
}

export interface SignalTrackRecordView {
  readonly outlooks: readonly StoredSignalOutlook[];
  readonly records: readonly SignalKindRecord[];
  /** Every measured mark, oldest due first. */
  readonly marks: readonly SignalMark[];
  readonly reviews: readonly SignalReview[];
  readonly lessons: readonly SignalLesson[];
}

export interface SignalMark {
  readonly outlook: StoredSignalOutlook;
  readonly estimate: OutlookEstimate;
  readonly result: Extract<OutlookResult, { status: "done" }>;
  /** Went the way the signal pointed. */
  readonly right: boolean;
}

/** Measured marks that deserve a review and have none that stands (D-055), oldest due first. */
export function marksToReview(view: Pick<SignalTrackRecordView, "marks" | "reviews">): SignalMark[] {
  const reviewed = new Set(view.reviews.map((r) => `${r.outlookId}|${r.months}`));
  return view.marks.filter((m) => needsReview(m.estimate, m.result) && !reviewed.has(`${m.outlook.id}|${m.estimate.months}`));
}

/** Every estimate with the record per kind, measured on prices stored up to `today`. */
export async function loadSignalTrackRecord(db: Database, userId: string, today: PlainDate): Promise<SignalTrackRecordView> {
  const [outlooks, reviews] = await Promise.all([signalOutlooksRepository(db, userId).list(), signalReviewsRepository(db, userId).standing()]);
  if (outlooks.length === 0) return { outlooks, records: [], marks: [], reviews, lessons: [] };
  const ids = [...new Set(outlooks.flatMap((o) => [o.securityId, ...(o.benchmarkSecurityId ? [o.benchmarkSecurityId] : [])]))];
  const facts = await loadPriceFacts(db, ids, outlooks[0]!.madeOn, today);
  const marks = outlooks
    .flatMap((outlook) =>
      outlook.estimates.flatMap((estimate): SignalMark[] => {
        const result = outlookResult(outlook, estimate, today, facts);
        return result.status === "done" ? [{ outlook, estimate, result, right: result.beat === (outlook.direction === "opportunity") }] : [];
      }),
    )
    .sort((a, b) => compareDates(a.result.due, b.result.due));
  return { outlooks, records: signalTrackRecord(outlooks, today, facts), marks, reviews, lessons: signalLessons(reviews) };
}

export const percent = (d: Decimal, digits = 0) => `${d.greaterThan(0) ? "+" : ""}${d.times(100).toFixed(digits)}%`;

/** The bottom of a range is cut off at losing everything, so "below -100%" would describe the impossible. */
const NEAR_TOTAL_LOSS = "-0.95";

/** One estimate in words, with both sides of the range. */
export function outlookLine(e: StoredSignalOutlook["estimates"][number]): string {
  const worst = e.low80.greaterThan(NEAR_TOTAL_LOSS) ? `below ${percent(e.low80)}` : "close to a total loss";
  return `${e.months === 1 ? "1 month" : `${e.months} months`}: half the time between ${percent(e.low50)} and ${percent(e.high50)} against the market; one time in ten ${worst}, one in ten above ${percent(e.high80)}. Centre ${percent(e.expected, 1)}; ${e.beatProbability.times(100).toFixed(0)}% chance of beating it.`;
}

export interface SignalRecordRow {
  readonly kind: string;
  readonly label: string;
  readonly direction: "opportunity" | "warning";
  readonly months: number;
  readonly measured: number;
  readonly right: number;
  readonly averageExcess: string | null;
  readonly averageExpected: string | null;
  readonly inHalfRange: number;
  readonly brier: string | null;
  readonly pending: number;
  readonly missingPrice: number;
  readonly note: string;
}

/** Plain figures for screens and the connector. */
export function signalRecordRows(records: readonly SignalKindRecord[]): SignalRecordRow[] {
  return records.map((r) => ({
    kind: r.kind,
    label: SIGNAL_LABELS[r.kind as SignalKind] ?? r.kind,
    direction: r.direction,
    months: r.months,
    measured: r.measured,
    right: r.right,
    averageExcess: r.averageExcess ? percent(r.averageExcess, 1) : null,
    averageExpected: r.averageExpected ? percent(r.averageExpected, 1) : null,
    inHalfRange: r.inHalfRange,
    brier: r.brier?.toFixed(3) ?? null,
    pending: r.pending,
    missingPrice: r.missingPrice,
    note: r.measured === 0 ? "Nothing measured yet" : r.measured < MIN_RESULTS_TO_JUDGE ? `Too few to judge (${MIN_RESULTS_TO_JUDGE} needed)` : "Enough to judge",
  }));
}
