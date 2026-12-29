import { toDecimal, type Decimal } from "@/core/finance";
import type { EpochDay } from "@/core/marketdata";
import { buyAt, heldFor } from "./mispriced-backtest";
import { changeBetween, lastOnOrBefore, type PriceSeries } from "./signal-backtest";

/**
 * Does an event in a company's filings point to more big winners than picking
 * any share of the same size that month? Judged on the average return and on
 * how many shares doubled and halved, because Orion looks for big gains. Pure.
 *
 * The events and the pass mark were written down before the test was run.
 */

export const EVENTS = {
  new_stake: "An investor discloses 5% or more with a view to influence (first Schedule 13D in three years)",
  spin_off: "A company separated from its parent, or listed without raising money (Form 10), a month after it starts trading",
  material_deal: "A material agreement announced with a press release, with no loan, share sale or takeover in the same notice (8-K item 1.01)",
  strong_result: "The share price jumps 15% or more on a results notice (8-K item 2.02)",
  weak_result: "The share price falls 15% or more on a results notice, for comparison",
  insiders_after_fall: "Three or more insiders buy within 30 days after the share fell 30% or more in a year",
} as const;
export type EventKind = keyof typeof EVENTS;

/** Results are judged apart before and from this year. */
export const EVENT_CHECK_FROM = 2019;
export const EVENT_HOLDS = [12, 24] as const;
/** Fewer than this in any part is too few to judge. */
export const EVENT_MIN = 100;
/** An event must have at least this many times the usual share of doublers. */
export const EVENT_DOUBLED_TIMES = "1.2";

const DEAL_NOT = ["1.02", "1.03", "2.01", "2.03", "3.02", "5.01"];

/** An 8-K that announces an agreement and none of a loan, a share sale, a takeover or an ended contract. */
export function isMaterialDeal(items: readonly string[]): boolean {
  return items.includes("1.01") && (items.includes("7.01") || items.includes("8.01")) && !items.some((i) => DEAL_NOT.includes(i));
}

/** Price change from the last close before a notice to the first close at least a day after it; null when a price is missing on either side. */
export function reactionTo(s: PriceSeries, day: EpochDay): Decimal | null {
  const before = lastOnOrBefore(s.days, day - 1);
  const after = lastOnOrBefore(s.days, day) + 1;
  if (before < 0 || after >= s.days.length || day - s.days[before]! > 7 || s.days[after]! - day > 7) return null;
  return changeBetween(s, before, after);
}

/** What every share of one size, bought at the start of one month, went on to do. */
export interface Usual {
  readonly count: number;
  readonly mean: Decimal;
  readonly doubled: Decimal;
  readonly halved: Decimal;
}

const doubled = (c: Decimal) => c.greaterThanOrEqualTo(1);
const halved = (c: Decimal) => c.lessThanOrEqualTo("-0.5");
const average = (xs: readonly Decimal[]) => xs.reduce((s, x) => s.plus(x), toDecimal(0)).dividedBy(xs.length);
const shareOf = (xs: readonly Decimal[], test: (c: Decimal) => boolean) => toDecimal(xs.filter(test).length).dividedBy(xs.length);

export function usual(changes: readonly Decimal[]): Usual | null {
  return changes.length === 0 ? null : { count: changes.length, mean: average(changes), doubled: shareOf(changes, doubled), halved: shareOf(changes, halved) };
}

export interface EventResult {
  readonly change: Decimal;
  readonly index: Decimal;
  readonly usual: Usual;
}

/** One share bought at the first price after the event's day; null when it or the fund has no price. */
export function eventChange(s: PriceSeries, index: PriceSeries, day: EpochDay, months: number): { change: Decimal; index: Decimal } | null {
  const from = buyAt(s, day + 1);
  const fund = from === null ? null : buyAt(index, s.days[from]!);
  const held = from === null ? null : heldFor(s, from, months);
  const fundHeld = fund === null ? null : heldFor(index, fund, months);
  return held && fundHeld ? { change: held.change, index: fundHeld.change } : null;
}

export interface EventSummary {
  readonly measured: number;
  readonly mean: Decimal;
  readonly overIndex: Decimal;
  readonly overUsual: Decimal;
  readonly doubled: Decimal;
  readonly usualDoubled: Decimal;
  readonly halved: Decimal;
  readonly usualHalved: Decimal;
}

export function summariseEvents(results: readonly EventResult[]): EventSummary | null {
  if (results.length === 0) return null;
  const changes = results.map((r) => r.change);
  return {
    measured: results.length,
    mean: average(changes),
    overIndex: average(results.map((r) => r.change.minus(r.index))),
    overUsual: average(results.map((r) => r.change.minus(r.usual.mean))),
    doubled: shareOf(changes, doubled),
    usualDoubled: average(results.map((r) => r.usual.doubled)),
    halved: shareOf(changes, halved),
    usualHalved: average(results.map((r) => r.usual.halved)),
  };
}

/**
 * The pass mark, for both holding times before and from EVENT_CHECK_FROM: a
 * better average than shares of the same size, at least EVENT_DOUBLED_TIMES as
 * many doublers, and more doublers for each share that halved than usual.
 */
export function passesPart(s: EventSummary | null): boolean {
  return (
    s !== null &&
    s.measured >= EVENT_MIN &&
    s.overUsual.greaterThan(0) &&
    s.doubled.greaterThanOrEqualTo(s.usualDoubled.times(EVENT_DOUBLED_TIMES)) &&
    s.doubled.times(s.usualHalved).greaterThan(s.usualDoubled.times(s.halved))
  );
}

const pct = (d: Decimal) => `${d.times(100).toFixed(1)}%`;

/** One log line: totals only, never a company (the log is public). */
export function eventLine(s: EventSummary): string {
  return `${s.measured} bought, mean ${pct(s.mean)}, over index ${pct(s.overIndex)}, over usual ${pct(s.overUsual)}, doubled ${pct(s.doubled)} (usual ${pct(s.usualDoubled)}), halved ${pct(s.halved)} (usual ${pct(s.usualHalved)}) ${passesPart(s) ? "PASS" : "no"}`;
}

/** Fall over the year before a day, from the last prices before it; null when either is missing. */
export function yearChange(s: PriceSeries, day: EpochDay): Decimal | null {
  const now = lastOnOrBefore(s.days, day);
  const then = lastOnOrBefore(s.days, day - 365);
  return then < 0 || day - s.days[now]! > 20 || day - 365 - s.days[then]! > 20 ? null : changeBetween(s, then, now);
}
