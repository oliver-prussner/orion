import { addDays, daysBetween, type PlainDate } from "./dates";
import { toDecimal, type Decimal } from "./decimal";
import type { ReportedPeriod } from "./ratios";

/**
 * Quarters side by side (D-109). US companies report three quarters and then
 * the year, so the fourth quarter is the year less the other three. Growth is
 * against the same quarter a year earlier, which takes out the seasons.
 */

export const QUARTER_LINES = ["revenue", "operating_income", "net_income"] as const;
export type QuarterLine = (typeof QUARTER_LINES)[number];

export interface Quarter {
  readonly fiscalPeriod: string;
  readonly periodEnd: PlainDate;
  readonly currency: string;
  readonly lines: Partial<Record<QuarterLine, Decimal>>;
  /** True for a fourth quarter worked out as the year less three quarters. */
  readonly derived: boolean;
}

export interface QuarterTrend extends Quarter {
  /** Revenue against the same quarter a year earlier, as a fraction. */
  readonly revenueGrowth: Decimal | null;
  readonly operatingMargin: Decimal | null;
  /** Operating margin less that of the same quarter a year earlier. */
  readonly marginChange: Decimal | null;
}

/** Days between two period ends for them to be a quarter apart (13 or 14 weeks, or three months). */
const QUARTER_GAP = [80, 100] as const;
const YEAR_GAP = [350, 380] as const;
const apart = (from: PlainDate, to: PlainDate, [min, max]: readonly [number, number]) => {
  const days = daysBetween(from, to);
  return days >= min && days <= max;
};

/** Reported quarters plus each fourth quarter that three quarters and a year allow, oldest first. */
export function withFourthQuarters(periods: readonly ReportedPeriod[]): Quarter[] {
  const reported: Quarter[] = periods
    .filter((p) => p.periodLength === "quarter")
    .map((p) => ({ fiscalPeriod: p.fiscalPeriod, periodEnd: p.periodEnd, currency: p.currency, lines: pick(p.lines), derived: false }));
  const out = [...reported];
  for (const year of periods.filter((p) => p.periodLength === "annual")) {
    if (reported.some((q) => q.periodEnd === year.periodEnd)) continue;
    // Walk back from the year end: each quarter must end about a quarter before the next.
    const three: Quarter[] = [];
    let next = year.periodEnd;
    for (let i = 0; i < 3; i++) {
      const q = reported.find((r) => r.currency === year.currency && apart(r.periodEnd, next, QUARTER_GAP));
      if (!q) break;
      three.push(q);
      next = q.periodEnd;
    }
    if (three.length < 3) continue;
    const lines: Partial<Record<QuarterLine, Decimal>> = {};
    for (const code of QUARTER_LINES) {
      const total = year.lines[code];
      const parts = three.map((q) => q.lines[code]);
      if (total === undefined || parts.some((v) => v === undefined)) continue;
      lines[code] = parts.reduce<Decimal>((left, v) => left.minus(v!), total);
    }
    // Sales at or below zero mean the year and the quarters were not counted the same way.
    if (!lines.revenue || lines.revenue.lte(0)) continue;
    out.push({ fiscalPeriod: `Q4 ${year.fiscalPeriod}`, periodEnd: year.periodEnd, currency: year.currency, lines, derived: true });
  }
  return out.sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
}

function pick(lines: ReportedPeriod["lines"]): Partial<Record<QuarterLine, Decimal>> {
  return Object.fromEntries(QUARTER_LINES.flatMap((c) => (lines[c] === undefined ? [] : [[c, lines[c]]])));
}

const margin = (q: Quarter): Decimal | null => (q.lines.revenue?.gt(0) && q.lines.operating_income ? q.lines.operating_income.div(q.lines.revenue) : null);

/** Every quarter with its growth and margin against a year earlier, oldest first. */
export function quarterTrends(periods: readonly ReportedPeriod[]): QuarterTrend[] {
  const quarters = withFourthQuarters(periods);
  return quarters.map((q) => {
    const before = quarters.find((x) => x.currency === q.currency && apart(x.periodEnd, q.periodEnd, YEAR_GAP));
    const operatingMargin = margin(q);
    const earlier = before ? margin(before) : null;
    return {
      ...q,
      revenueGrowth: before?.lines.revenue?.gt(0) && q.lines.revenue ? q.lines.revenue.div(before.lines.revenue).minus(1) : null,
      operatingMargin,
      marginChange: operatingMargin && earlier ? operatingMargin.minus(earlier) : null,
    };
  });
}

/** Sales growth must change by this much from one quarter to the next (5 points)... */
export const QUARTER_GROWTH_POINTS = toDecimal("0.05");
/** ...and by this share of the growth before it: from 60% to 54% is not a turn, from 20% to 14% is... */
export const QUARTER_GROWTH_SHARE = toDecimal("0.25");
/** ...and the operating margin by this much on a year earlier (3 points). */
export const QUARTER_MARGIN_POINTS = toDecimal("0.03");
/** A turn up also needs sales growing at least this fast. */
export const QUARTER_MIN_GROWTH = toDecimal("0.10");
/** A quarter older than this is no longer news: the next one is out or due. */
export const QUARTER_FRESH_DAYS = 100;

export interface QuarterTurn {
  readonly direction: "up" | "down";
  readonly latest: QuarterTrend;
  readonly previous: QuarterTrend;
}

/**
 * Whether the newest quarter turned: sales growth sped up and the margin
 * widened, or growth slowed and the margin shrank. Both are needed, since
 * either alone moves with one large order or one large cost.
 */
export function quarterTurn(trends: readonly QuarterTrend[], day: PlainDate): QuarterTurn | null {
  const latest = trends.at(-1);
  const previous = trends.at(-2);
  if (!latest || !previous || !apart(previous.periodEnd, latest.periodEnd, QUARTER_GAP)) return null;
  if (latest.periodEnd > day || addDays(latest.periodEnd, QUARTER_FRESH_DAYS) < day) return null;
  if (!latest.revenueGrowth || !previous.revenueGrowth || !latest.marginChange) return null;
  const change = latest.revenueGrowth.minus(previous.revenueGrowth);
  if (change.abs().lt(QUARTER_GROWTH_POINTS) || change.abs().lt(previous.revenueGrowth.abs().times(QUARTER_GROWTH_SHARE))) return null;
  if (change.gt(0) && latest.revenueGrowth.gte(QUARTER_MIN_GROWTH) && latest.marginChange.gte(QUARTER_MARGIN_POINTS)) return { direction: "up", latest, previous };
  if (change.lt(0) && latest.marginChange.lte(QUARTER_MARGIN_POINTS.neg())) return { direction: "down", latest, previous };
  return null;
}

export interface LastFourQuarters {
  readonly periodEnd: PlainDate;
  readonly currency: string;
  /** Sums of the four quarters; a line missing from any of them is left out. */
  readonly lines: Partial<Record<QuarterLine, Decimal>>;
  readonly year: { readonly fiscalPeriod: string; readonly periodEnd: PlainDate };
  /** Sales against the last full year, as a fraction. */
  readonly revenueChange: Decimal | null;
  /** Operating profit against the last full year, as a fraction; null when that year made none. */
  readonly operatingChange: Decimal | null;
}

/**
 * The last four quarters added up, when they run past the last full year
 * (D-114). Null when they are the year itself, or when one is missing.
 */
export function lastFourQuarters(periods: readonly ReportedPeriod[]): LastFourQuarters | null {
  const year = periods.filter((p) => p.periodLength === "annual").reduce<ReportedPeriod | null>((a, b) => (a && a.periodEnd >= b.periodEnd ? a : b), null);
  const four = withFourthQuarters(periods).slice(-4);
  const last = four.at(-1);
  if (!year || !last || four.length < 4 || last.periodEnd <= year.periodEnd) return null;
  // More than a year on, the accounts are missing a year, so the comparison would skip one.
  if (daysBetween(year.periodEnd, last.periodEnd) > YEAR_GAP[0]) return null;
  if (four.some((q, i) => q.currency !== year.currency || (i > 0 && !apart(four[i - 1]!.periodEnd, q.periodEnd, QUARTER_GAP)))) return null;
  const lines: Partial<Record<QuarterLine, Decimal>> = {};
  for (const code of QUARTER_LINES) {
    const parts = four.map((q) => q.lines[code]);
    if (parts.some((v) => v === undefined)) continue;
    lines[code] = parts.reduce<Decimal>((sum, v) => sum.plus(v!), toDecimal(0));
  }
  const change = (code: QuarterLine) => (lines[code] && year.lines[code]?.gt(0) ? lines[code].div(year.lines[code]).minus(1) : null);
  return { periodEnd: last.periodEnd, currency: last.currency, lines, year: { fiscalPeriod: year.fiscalPeriod, periodEnd: year.periodEnd }, revenueChange: change("revenue"), operatingChange: change("operating_income") };
}
