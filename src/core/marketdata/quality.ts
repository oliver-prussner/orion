import { daysBetween, toDecimal, type Decimal, type PlainDate } from "@/core/finance";

/**
 * Market data quality checks (ARCHITECTURE §6, issue #172). Pure: they read
 * stored data and describe what looks wrong. Nothing is corrected
 * automatically; problems are shown so figures built on them can be doubted.
 */

export type QualityCheck = "price_jump" | "price_gap" | "statement_parts" | "balance_sheet";

export interface QualityFinding {
  readonly securityId: string;
  readonly check: QualityCheck;
  /** The day the problem is about (a trading day or a period end). */
  readonly subjectDate: PlainDate;
  /** Plain-language description. */
  readonly detail: string;
}

/** A close-to-close move of this much (25%) needs a reason (D-119). A three for two split moves the price by a third. */
export const PRICE_JUMP_THRESHOLD = toDecimal("0.25");
/** Real news at least doubles both the shares and the money traded. A split leaves the money as it was. */
export const EXPLAINED_TURNOVER = 2;
/** A split within this many days explains a jump. */
export const SPLIT_WINDOW_DAYS = 3;
/** Trading at least this many times the usual on a jump day, in shares and in money, means the market really moved. */
export const REAL_MOVE_TURNOVER = 3;
/** The usual trading is the median of up to this many earlier days with any trades (halts leave days with none)... */
export const USUAL_TRADING_DAYS = 20;
/** ...and needs at least this many of them. */
export const USUAL_TRADING_MIN_DAYS = 5;
/** More calendar days than this between closes is a gap (the longest market holidays are about 4 days). */
export const PRICE_GAP_DAYS = 7;
/** Assets may differ from liabilities plus parent equity by this much (non-controlling interests, rounding). */
export const BALANCE_TOLERANCE = toDecimal("0.1");

const pct = (d: Decimal) => `${d.times(100).toFixed(0)}%`;

export interface DayTraded {
  readonly date: PlainDate;
  readonly close: Decimal;
  readonly volume?: Decimal | null;
}

const median = (values: readonly Decimal[]): Decimal => {
  const sorted = [...values].sort((a, b) => a.comparedTo(b));
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : sorted[mid - 1]!.plus(sorted[mid]!).div(2);
};

/**
 * Whether trading on day `i` shows its jump was real news. Both shares and
 * money traded must be far above usual: an unrecorded split multiplies the
 * shares but not the money, and a mistyped price the money but not the shares.
 */
export function tradedLikeNews(days: readonly DayTraded[], i: number, times: number = REAL_MOVE_TURNOVER): boolean {
  const { close, volume } = days[i]!;
  if (!volume || volume.isZero()) return false;
  const before = days
    .slice(0, i)
    .filter((d): d is DayTraded & { volume: Decimal } => !!d.volume && !d.volume.isZero())
    .slice(-USUAL_TRADING_DAYS);
  if (before.length < USUAL_TRADING_MIN_DAYS) return false;
  const shares = median(before.map((d) => d.volume));
  const money = median(before.map((d) => d.volume.times(d.close)));
  return volume.gte(shares.times(times)) && volume.times(close).gte(money.times(times));
}

/** Jumps with neither a split nor the heavy trading of real news, and gaps between closes. `closes` oldest first, one per day. */
export function checkPrices(
  securityId: string,
  closes: readonly DayTraded[],
  splitExDates: readonly PlainDate[] = [],
): QualityFinding[] {
  const findings: QualityFinding[] = [];
  for (let i = 1; i < closes.length; i++) {
    const prev = closes[i - 1]!;
    const cur = closes[i]!;
    const gap = daysBetween(prev.date, cur.date);
    if (gap > PRICE_GAP_DAYS) {
      findings.push({ securityId, check: "price_gap", subjectDate: cur.date, detail: `No closes for ${gap} days, from ${prev.date} to ${cur.date}.` });
    }
    if (prev.close.isZero()) continue;
    const move = cur.close.div(prev.close).minus(1);
    if (move.abs().greaterThanOrEqualTo(PRICE_JUMP_THRESHOLD) && !splitExDates.some((d) => Math.abs(daysBetween(d, cur.date)) <= SPLIT_WINDOW_DAYS) && !tradedLikeNews(closes, i, EXPLAINED_TURNOVER)) {
      findings.push({
        securityId,
        check: "price_jump",
        subjectDate: cur.date,
        detail: `Close moved ${move.isPositive() ? "+" : ""}${pct(move)} (${prev.close.toString()} on ${prev.date} to ${cur.close.toString()}) with no split recorded. Check for a split, consolidation or bad price.`,
      });
    }
  }
  return findings;
}

interface StatementForCheck {
  readonly type: string;
  readonly fiscalPeriod: string;
  readonly periodEnd: PlainDate;
  readonly lineItems: readonly { code: string | null; value: Decimal }[];
}

/** Balance sheets whose parts exceed their totals or that do not roughly balance. */
export function checkStatements(securityId: string, statements: readonly StatementForCheck[]): QualityFinding[] {
  const findings: QualityFinding[] = [];
  for (const s of statements) {
    if (s.type !== "balance_sheet") continue;
    const line = (code: string) => s.lineItems.find((l) => l.code === code)?.value ?? null;
    const parts: [string, string, string, string][] = [
      ["current_assets", "total_assets", "Current assets", "total assets"],
      ["current_liabilities", "total_liabilities", "Current liabilities", "total liabilities"],
      ["cash", "current_assets", "Cash", "current assets"],
    ];
    for (const [partCode, totalCode, partLabel, totalLabel] of parts) {
      const part = line(partCode);
      const total = line(totalCode);
      if (part && total && part.greaterThan(total)) {
        findings.push({ securityId, check: "statement_parts", subjectDate: s.periodEnd, detail: `${s.fiscalPeriod}: ${partLabel} (${part.toString()}) are more than ${totalLabel} (${total.toString()}).` });
      }
    }
    const assets = line("total_assets");
    const liabilities = line("total_liabilities");
    const equity = line("shareholders_equity");
    if (assets && liabilities && equity && assets.greaterThan(0)) {
      const others = line("other_equity_claims");
      const claims = liabilities.plus(equity).plus(others ?? 0);
      const diff = assets.minus(claims);
      if (diff.abs().div(assets).greaterThan(BALANCE_TOLERANCE)) {
        findings.push({
          securityId,
          check: "balance_sheet",
          subjectDate: s.periodEnd,
          detail: `${s.fiscalPeriod}: total assets (${assets.toString()}) differ from liabilities plus equity${others ? " and outside owners' share" : ""} (${claims.toString()}) by ${pct(diff.abs().div(assets))}.`,
        });
      }
    }
  }
  return findings;
}
