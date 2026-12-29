import { addMonths, plainDate, toDecimal, type Decimal } from "@/core/finance";
import { dayToDate, epochDay, type EpochDay } from "@/core/marketdata";
import { BACKTEST_MIN_PRICE, changeBetween, lastOnOrBefore, quantile, type PriceSeries } from "./signal-backtest";

/**
 * What shares did after a discovery rule picked them, on SEC's
 * fails-to-deliver closes (D-059), which keep companies that later failed or
 * were bought. Beside the average it counts the shares that at least doubled
 * and those that lost half or more: a search for big gains is judged by both.
 * Dividends are left out for shares and fund alike. Pure.
 */

/** Small shares are missing from SEC's files on more days than large ones. */
export const HOLD_PRICE_WINDOW_DAYS = 20;
/** A gain counts at most this much in the capped average, so one share can't carry a rule. */
const GAIN_CAP = "3";

export interface Held {
  readonly change: Decimal;
  /** The share stopped being priced before the end; its last price was kept. */
  readonly ended: boolean;
}

/** Position of the first price on or after a day, inside the window and at least a dollar; null when there is none. */
export function buyAt(s: PriceSeries, day: EpochDay): number | null {
  const i = lastOnOrBefore(s.days, day - 1) + 1;
  return i < s.days.length && s.days[i]! - day <= HOLD_PRICE_WINDOW_DAYS && s.prices[i]! >= BACKTEST_MIN_PRICE ? i : null;
}

/** Price change from a position for `months`; null when no price is near the end though the share was still priced later. */
export function heldFor(s: PriceSeries, from: number, months: number): Held | null {
  const due = epochDay(addMonths(plainDate(dayToDate(s.days[from]!)), months));
  let to = lastOnOrBefore(s.days, due);
  if (due - s.days[to]! > HOLD_PRICE_WINDOW_DAYS) {
    if (to === s.days.length - 1) return { change: changeBetween(s, from, to), ended: true };
    if (s.days[to + 1]! - due > HOLD_PRICE_WINDOW_DAYS) return null;
    to += 1;
  }
  return { change: changeBetween(s, from, to), ended: false };
}

/** How many of today's shares one share at a day has become, from splits between then and a position. */
export function splitsSince(s: PriceSeries, day: EpochDay, position: number): Decimal {
  return s.breaks.reduce((m, b) => (s.days[b.at]! > day && b.at <= position ? m.times(b.multiplier) : m), toDecimal(1));
}

/** One share a rule picked, with its own and the comparison's results over the same months. */
export interface HeldResult extends Held {
  readonly year: number;
  /** The index fund. */
  readonly index: Decimal;
  /** The average of every company searched that year. */
  readonly peers: Decimal;
}

export interface HeldSummary {
  readonly measured: number;
  readonly ended: number;
  readonly mean: Decimal;
  readonly cappedMean: Decimal;
  readonly median: Decimal;
  readonly meanOverIndex: Decimal;
  readonly meanOverPeers: Decimal;
  /** Share that at least doubled, and that lost half or more. */
  readonly doubled: Decimal;
  readonly halved: Decimal;
  /** Years in which the picks' average beat every company searched, and the index. */
  readonly years: number;
  readonly yearsOverPeers: number;
  readonly yearsOverIndex: number;
}

const average = (xs: readonly Decimal[]) => xs.reduce((s, x) => s.plus(x), toDecimal(0)).dividedBy(xs.length);

export function summariseHeld(results: readonly HeldResult[]): HeldSummary | null {
  if (results.length === 0) return null;
  const share = (n: number) => toDecimal(n).dividedBy(results.length);
  const changes = results.map((r) => r.change).sort((a, b) => a.comparedTo(b));
  const years = [...new Set(results.map((r) => r.year))].map((y) => results.filter((r) => r.year === y));
  const wins = (against: (r: HeldResult) => Decimal) => years.filter((list) => average(list.map((r) => r.change.minus(against(r)))).greaterThan(0)).length;
  return {
    measured: results.length,
    ended: results.filter((r) => r.ended).length,
    mean: average(changes),
    cappedMean: average(changes.map((c) => (c.greaterThan(GAIN_CAP) ? toDecimal(GAIN_CAP) : c))),
    median: quantile(changes, "0.5"),
    meanOverIndex: average(results.map((r) => r.change.minus(r.index))),
    meanOverPeers: average(results.map((r) => r.change.minus(r.peers))),
    doubled: share(changes.filter((c) => c.greaterThanOrEqualTo(1)).length),
    halved: share(changes.filter((c) => c.lessThanOrEqualTo("-0.5")).length),
    years: years.length,
    yearsOverPeers: wins((r) => r.peers),
    yearsOverIndex: wins((r) => r.index),
  };
}

const pct = (d: Decimal) => `${d.times(100).toFixed(1)}%`;

/** One log line: totals only, never a company (the log is public). */
export function heldLine(s: HeldSummary): string {
  return `${s.measured} held (${s.ended} ended early), mean ${pct(s.mean)}, capped ${pct(s.cappedMean)}, median ${pct(s.median)}, over index ${pct(s.meanOverIndex)}, over peers ${pct(s.meanOverPeers)}, doubled ${pct(s.doubled)}, halved ${pct(s.halved)}, years ahead of peers ${s.yearsOverPeers}/${s.years}, of index ${s.yearsOverIndex}/${s.years}`;
}
