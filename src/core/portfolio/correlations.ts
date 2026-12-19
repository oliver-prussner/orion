import { pricesRepository } from "@/core/db/repositories/prices";
import { addDays, averageCorrelation, correlationPairs, movesTogetherGroups, type CorrelationPair, type Decimal, type PlainDate } from "@/core/finance";
import type { PortfolioDatabase } from "./snapshot";

/** Days of stored closes the correlations look back over. */
export const CORRELATION_DAYS = 365;

export interface HoldingCorrelations {
  readonly from: PlainDate;
  readonly to: PlainDate;
  /** Pairs with enough shared trading days, highest first. */
  readonly pairs: readonly CorrelationPair[];
  /** Groups of securities that moved closely together (see MOVES_TOGETHER). */
  readonly groups: readonly string[][];
  readonly average: Decimal | null;
  /** Securities with too few stored closes to compare. */
  readonly tooShort: readonly string[];
}

/**
 * Correlations between the given securities from their stored daily closes over
 * the last year, each in its own trading currency. Read only.
 */
export async function holdingCorrelations(db: PortfolioDatabase, securityIds: readonly string[], asOf: PlainDate): Promise<HoldingCorrelations> {
  const from = addDays(asOf, -CORRELATION_DAYS);
  const closes = securityIds.length > 1 ? await pricesRepository(db).closesBetween(securityIds, from, asOf) : [];
  const series = new Map<string, { date: PlainDate; close: Decimal }[]>();
  const currencyOf = new Map<string, string>();
  // Closes come ordered by security and date; keep only the latest currency's run so a change of listing does not mix units.
  for (const c of closes) currencyOf.set(c.securityId, c.currency);
  for (const c of closes) {
    if (c.currency !== currencyOf.get(c.securityId) || c.date < from) continue;
    const list = series.get(c.securityId) ?? [];
    list.push({ date: c.date, close: c.close });
    series.set(c.securityId, list);
  }
  const pairs = correlationPairs(series);
  const compared = new Set(pairs.flatMap((p) => [p.a, p.b]));
  return {
    from,
    to: asOf,
    pairs,
    groups: movesTogetherGroups(pairs),
    average: averageCorrelation(pairs),
    tooShort: securityIds.length > 1 ? securityIds.filter((id) => !compared.has(id)) : [],
  };
}
