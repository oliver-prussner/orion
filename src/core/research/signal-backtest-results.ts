import { cautiousAverage, OUTLOOK_HORIZONS_MONTHS, type Decimal, type OutlookHorizon } from "@/core/finance";
import { SIZE_BANDS, type SizeBand } from "./signal-backtest";
import { BACKTEST_DATA, type BacktestRow } from "./signal-backtest-data";
import type { SignalKind } from "./signals";

/**
 * Orion's own test of its signal rules on past US data (D-059), ready to use:
 * where the centre of a new estimate starts, and plain words for screens. It
 * is history, not Orion's live record, and is always labelled so.
 */

/** Fewer past cases than this say too little about a kind and size. */
export const MIN_BACKTEST_CASES = 100;

const row = (kind: SignalKind, size: SizeBand, months: OutlookHorizon): BacktestRow | null => {
  const r = BACKTEST_DATA.results[kind]?.[size]?.[months];
  return r && r.measured >= MIN_BACKTEST_CASES ? r : null;
};

/** Average against the index per horizon after the caution for chance; null when the rule or size wasn't tested enough. */
export function testedEffect(kind: SignalKind, size: SizeBand): Record<OutlookHorizon, Decimal> | null {
  const rows = OUTLOOK_HORIZONS_MONTHS.map((m) => [m, row(kind, size, m)] as const);
  if (rows.some(([, r]) => !r)) return null;
  return Object.fromEntries(rows.map(([m, r]) => [m, cautiousAverage(r!.mean, r!.error)])) as Record<OutlookHorizon, Decimal>;
}

const pct = (fraction: string) => `${Number(fraction) > 0 ? "+" : ""}${(Number(fraction) * 100).toFixed(1)}%`;
const share = (fraction: string) => `${Math.round(Number(fraction) * 100)}%`;
const sizeLabel = (size: SizeBand) => SIZE_BANDS.find((b) => b.band === size)!.label;

/** One or two sentences for beside an estimate. */
export function testedSummary(kind: SignalKind, size: SizeBand): string | null {
  const [quarter, year] = [row(kind, size, 3), row(kind, size, 12)];
  if (!quarter || !year) return null;
  return `Orion tested this rule on ${quarter.measured.toLocaleString("en-AU")} past cases at US companies worth ${sizeLabel(size)}. On average they did ${pct(quarter.mean)} against the S&P 500 after 3 months and ${pct(year.mean)} after 12; ${share(year.beat)} beat it over the year. Companies that size as a group did ${pct(String(Number(year.mean) - Number(year.overAverage)))} over the same years.`;
}

export interface BacktestTableRow {
  readonly kind: SignalKind;
  readonly size: string;
  readonly months: OutlookHorizon;
  readonly measured: number;
  readonly average: string;
  readonly beat: string;
  readonly overAverage: string;
  /** The gap to similar companies is more than twice its error. */
  readonly clear: boolean;
}

/** Every tested rule and size after 3 and 12 months. */
export function backtestTable(): BacktestTableRow[] {
  return (Object.keys(BACKTEST_DATA.results) as SignalKind[]).flatMap((kind) =>
    SIZE_BANDS.flatMap(({ band }) =>
      ([3, 12] as const).flatMap((months) => {
        const r = row(kind, band, months);
        return r
          ? [{ kind, size: sizeLabel(band), months, measured: r.measured, average: pct(r.mean), beat: share(r.beat), overAverage: pct(r.overAverage), clear: Math.abs(Number(r.overAverage)) > 2 * Number(r.errorOverAverage) }]
          : [];
      }),
    ),
  );
}

export const BACKTEST_PERIOD = BACKTEST_DATA.period;
