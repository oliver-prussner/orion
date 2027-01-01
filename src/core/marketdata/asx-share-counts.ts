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
  const [now, before] = await Promise.all([fileBefore(options, today), fileBefore(options, yearAgoDay(today))]);
  return now && shareCountsFrom(tickers, now, before);
}

async function fileBefore(options: AsicShortsOptions, day: PlainDate): Promise<ShortPositionReport | null> {
  try {
    return (await latestAsicShortPositions(options, day, 12))?.data ?? null;
  } catch (error) {
    if (error instanceof ProviderError) return null;
    throw error;
  }
}

/** Ordinary and stapled shares. Funds' units and depositary interests come and go without the company selling or buying a share. */
const OWN_SHARES = /\b(ORDINARY|STAPLED)$/i;
/** Counts that end up at a round multiple are share splits or consolidations. */
const ROUND_MULTIPLES = [2, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30, 40, 50, 100];

export interface AsxShareChange {
  readonly ticker: string;
  readonly name: string;
  readonly shares: Decimal;
  readonly before: Decimal;
  /** 0.10 is a tenth more shares than a year before. */
  readonly change: Decimal;
  /** The same over about the last three months; null when the company was not in that file. */
  readonly recent: Decimal | null;
  readonly shortPercent: Decimal;
}

function isSplit(times: Decimal): boolean {
  const up = times.greaterThan(1) ? times : toDecimal(1).dividedBy(times);
  return ROUND_MULTIPLES.some((m) => up.dividedBy(m).minus(1).abs().lessThan("0.02"));
}

/** Companies whose listed share count moved over the year, the largest fall first. */
export function shareChangesFrom(now: ShortPositionReport, yearAgo: ShortPositionReport, quarterAgo: ShortPositionReport | null): AsxShareChange[] {
  const [year, quarter] = [yearAgo, quarterAgo].map((r) => new Map(r?.positions.map((p) => [p.code, p])));
  return now.positions
    .flatMap((p): AsxShareChange[] => {
      const old = year!.get(p.code);
      if (!old?.inIssue.greaterThan(0) || !p.inIssue.greaterThan(0) || p.code.length !== 3 || !OWN_SHARES.test(p.product.trim())) return [];
      // A code can pass to another company.
      if (old.product.trim().slice(0, 4) !== p.product.trim().slice(0, 4)) return [];
      const times = p.inIssue.dividedBy(old.inIssue);
      if (isSplit(times) || times.times(SPLIT_TIMES).lessThan(1)) return [];
      const then = quarter!.get(p.code)?.inIssue;
      return [{ ticker: p.code, name: p.product.trim().replace(OWN_SHARES, "").trim(), shares: p.inIssue, before: old.inIssue, change: times.minus(1), recent: then?.greaterThan(0) ? p.inIssue.dividedBy(then).minus(1) : null, shortPercent: p.percent }];
    })
    .sort((a, b) => a.change.comparedTo(b.change));
}

/** Null when ASIC does not answer. */
export async function loadAsxShareChanges(options: AsicShortsOptions, today: PlainDate): Promise<{ on: PlainDate; yearBefore: PlainDate; quarterBefore: PlainDate | null; changes: AsxShareChange[] } | null> {
  const { year, month } = dateParts(today);
  const threeBack = plainDate(month > 3 ? `${year}-${String(month - 3).padStart(2, "0")}-01` : `${year - 1}-${String(month + 9).padStart(2, "0")}-01`);
  const [now, yearAgo, quarterAgo] = await Promise.all([fileBefore(options, today), fileBefore(options, yearAgoDay(today)), fileBefore(options, threeBack)]);
  return now && yearAgo && { on: now.tradeDate, yearBefore: yearAgo.tradeDate, quarterBefore: quarterAgo?.tradeDate ?? null, changes: shareChangesFrom(now, yearAgo, quarterAgo) };
}
