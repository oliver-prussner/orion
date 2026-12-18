import type { StoredClose } from "@/core/db/repositories/prices";
import type { LatestIntrinsicValue } from "@/core/db/repositories/valuations";
import { assessPrice, type Decimal, type PlainDate, type PriceAssessment } from "@/core/finance";

export interface ValuationGap {
  securityId: string;
  ticker: string;
  name: string;
  /** Whether the security is held, on a watchlist, or neither. */
  held: boolean;
  watched: boolean;
  valuation: { versionId: string; versionNumber: number; valuePerShare: Decimal; low: Decimal; high: Decimal; currency: string; asOf: PlainDate };
  price: { close: Decimal; currency: string; date: PlainDate } | null;
  /** Null when there is no price, or price and value are in different currencies. */
  assessment: PriceAssessment | null;
  /** True when the price is inside the low-to-high range of the valuation. */
  withinRange: boolean | null;
  /** Why no gap can be shown, in plain words; null when there is one. */
  pending: string | null;
}

/**
 * Price against each saved intrinsic value (latest version per security),
 * biggest margin of safety first; items without a usable price come last.
 * No required margin is applied here (0%), so `entryPrice` equals the value.
 */
export function valuationGaps(
  values: ReadonlyMap<string, LatestIntrinsicValue>,
  closes: ReadonlyMap<string, StoredClose>,
  securities: ReadonlyMap<string, { ticker: string; name: string }>,
  held: ReadonlySet<string>,
  watched: ReadonlySet<string>,
): ValuationGap[] {
  const gaps = [...values.values()].map((v): ValuationGap => {
    const close = closes.get(v.securityId) ?? null;
    let assessment: PriceAssessment | null = null;
    let pending: string | null = null;
    if (!close) pending = "No price loaded yet";
    else if (close.currency !== v.currency) pending = `Price is in ${close.currency}, value in ${v.currency}`;
    else if (!close.close.greaterThan(0) || !v.valuePerShare.greaterThan(0)) pending = "Price or value is not above zero";
    else assessment = assessPrice(v.valuePerShare, close.close, 0);
    const security = securities.get(v.securityId);
    return {
      securityId: v.securityId,
      ticker: security?.ticker ?? "?",
      name: security?.name ?? "",
      held: held.has(v.securityId),
      watched: watched.has(v.securityId),
      valuation: { versionId: v.versionId, versionNumber: v.versionNumber, valuePerShare: v.valuePerShare, low: v.low, high: v.high, currency: v.currency, asOf: v.asOf },
      price: close ? { close: close.close, currency: close.currency, date: close.date } : null,
      assessment,
      withinRange: assessment && close ? close.close.greaterThanOrEqualTo(v.low) && close.close.lessThanOrEqualTo(v.high) : null,
      pending,
    };
  });
  return gaps.sort((a, b) => {
    if (a.assessment && b.assessment) return b.assessment.marginOfSafety.comparedTo(a.assessment.marginOfSafety) || a.ticker.localeCompare(b.ticker);
    if (a.assessment) return -1;
    if (b.assessment) return 1;
    return a.ticker.localeCompare(b.ticker);
  });
}
