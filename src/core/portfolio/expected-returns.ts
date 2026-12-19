import { pricesRepository } from "@/core/db/repositories/prices";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { rebaseDownside, rebaseYearlyReturn, type Decimal, type PlainDate } from "@/core/finance";
import type { RiskTier } from "@/core/valuation/inputs";
import type { PortfolioDatabase } from "./snapshot";

/** Holding period the ranking and fit check compare on: the middle of the stored 1, 3 and 5 years. */
export const RANKING_YEARS = 3;

export interface ExpectedReturnNow {
  /** Expected yearly return over RANKING_YEARS as a fraction, at `priceDate`'s close. */
  readonly expectedReturn: Decimal | null;
  /** Fall to the bear value as a fraction of the same price; null when not known. */
  readonly downside: Decimal | null;
  readonly riskTier: RiskTier | null;
  readonly versionNumber: number;
  readonly valuedOn: PlainDate;
  /** Date of the price the figures are measured from. */
  readonly priceDate: PlainDate | null;
  /** True when the figures were moved from the valuation's price to the latest close. */
  readonly rebased: boolean;
  /** Why there is no expected return, when there is none. */
  readonly reason: string | null;
}

/**
 * Each security's latest valuation version's expected return and downside,
 * moved to the latest stored close (issue #194). Securities without a
 * valuation are left out of the map.
 */
export async function expectedReturnsNow(db: PortfolioDatabase, userId: string, securityIds: readonly string[], asOf: PlainDate): Promise<Map<string, ExpectedReturnNow>> {
  const out = new Map<string, ExpectedReturnNow>();
  if (securityIds.length === 0) return out;
  const [versions, closes] = await Promise.all([valuationsRepository(db, userId).latestExpectedReturns(securityIds), pricesRepository(db).latestCloses(securityIds, asOf)]);
  for (const [id, v] of versions) {
    const stored = v.expectedYearlyReturn?.[RANKING_YEARS] ?? null;
    const base = { riskTier: v.riskTier, versionNumber: v.versionNumber, valuedOn: v.asOf };
    if (stored === null || v.price === null) {
      out.set(id, { ...base, expectedReturn: null, downside: null, priceDate: null, rebased: false, reason: "The latest valuation has no scenario probabilities, so no expected return." });
      continue;
    }
    const close = closes.get(id);
    if (!close || close.currency !== v.currency || (v.priceDate !== null && close.date <= v.priceDate)) {
      out.set(id, { ...base, expectedReturn: stored, downside: v.downside, priceDate: v.priceDate, rebased: false, reason: null });
      continue;
    }
    out.set(id, {
      ...base,
      expectedReturn: rebaseYearlyReturn(stored, RANKING_YEARS, v.price, close.close),
      downside: v.downside === null ? null : rebaseDownside(v.downside, v.price, close.close),
      priceDate: close.date,
      rebased: true,
      reason: null,
    });
  }
  return out;
}
