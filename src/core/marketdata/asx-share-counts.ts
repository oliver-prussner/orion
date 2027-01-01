import { dateParts, plainDate, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { latestAsicShortPositions, type AsicShortsOptions, type ShortPositionReport } from "./adapters/asic-short-positions";
import { ProviderError } from "./errors";

/** A count that moved this much in a year is more often a split than shares sold or bought back. */
const SPLIT_TIMES = "1.5";

export interface AsxShareCount {
  readonly shares: Decimal;
  readonly on: PlainDate;
  readonly yearBefore: { readonly shares: Decimal; readonly on: PlainDate } | null;
  readonly maybeSplit: boolean;
}

/** The first day of the month a year ago: the same file serves a whole month, so few are read and kept. */
export function yearAgoDay(today: PlainDate): PlainDate {
  const { year, month } = dateParts(today);
  return plainDate(`${year - 1}-${String(month).padStart(2, "0")}-01`);
}

export function shareCountsFrom(tickers: readonly string[], now: ShortPositionReport, before: ShortPositionReport | null): Map<string, AsxShareCount> {
  const then = new Map(before?.positions.map((p) => [p.code, p.inIssue]));
  const out = new Map<string, AsxShareCount>();
  for (const { code, inIssue } of now.positions) {
    if (!tickers.includes(code) || !inIssue.greaterThan(0)) continue;
    const old = then.get(code);
    const known = before && old?.greaterThan(0) ? { shares: old, on: before.tradeDate } : null;
    const times = known ? inIssue.dividedBy(known.shares) : toDecimal(1);
    out.set(code, { shares: inIssue, on: now.tradeDate, yearBefore: known, maybeSplit: times.greaterThan(SPLIT_TIMES) || times.times(SPLIT_TIMES).lessThan(1) });
  }
  return out;
}

/**
 * Listed share counts from ASIC's daily short selling file (D-180), which gives
 * every company with a short position (about 750) its shares in issue. Null
 * when ASIC does not answer: the prices beside it are still worth giving.
 */
export async function loadAsxShareCounts(options: AsicShortsOptions, tickers: readonly string[], today: PlainDate): Promise<Map<string, AsxShareCount> | null> {
  const optional = async (day: PlainDate) => {
    try {
      return await latestAsicShortPositions(options, day, 12);
    } catch (error) {
      if (error instanceof ProviderError) return null;
      throw error;
    }
  };
  const [now, before] = await Promise.all([optional(today), optional(yearAgoDay(today))]);
  return now && shareCountsFrom(tickers, now.data, before?.data ?? null);
}
