import type { PortfolioDatabase } from "@/core/portfolio";
import { credibilityRepository } from "@/core/db/repositories/credibility";
import { compareDates, type Credibility, type PlainDate, type SubFactorInput } from "@/core/finance";

/**
 * The quality score's "promises and guidance kept" from the record Orion keeps
 * of what management promised and delivered (D-209), in place of a figure
 * somebody typed in.
 */

/** The factor in the quality templates that the record fills. */
export const PROMISES_KEPT = "guidance_delivery";

/** Results a record needs before it counts: one or two say little about a management. */
export const ENOUGH_RESULTS = 4;

/** How the source of a figure read from the record begins. */
const RECORD_SOURCE = "Orion's record of what management promised";

export const fromPromiseRecord = (input: { readonly source: string }): boolean => input.source.startsWith(RECORD_SOURCE);

/** The share kept as a score figure (partly kept counts half); null while the record is too short. */
export function promisesKept(record: Credibility | undefined, today: PlainDate): SubFactorInput | null {
  if (!record || record.resolved < ENOUGH_RESULTS || !record.hitRatePercent || !record.latestResult) return null;
  return {
    kind: "metric",
    value: record.hitRatePercent.dividedBy(100).toDecimalPlaces(4),
    evidence: {
      asOf: compareDates(record.latestResult, today) > 0 ? today : record.latestResult,
      category: 2,
      source: `${RECORD_SOURCE}: ${record.delivered} kept, ${record.partly} partly and ${record.missed} missed, of ${record.resolved} with a known result`,
    },
  };
}

/** The same for several companies, read once; a company whose record is too short is absent. */
export async function loadPromisesKept(db: PortfolioDatabase, userId: string, securityIds: readonly string[], today: PlainDate): Promise<Map<string, SubFactorInput>> {
  const records = await credibilityRepository(db, userId).scores(securityIds, today);
  return new Map([...records].flatMap(([id, record]) => {
    const input = promisesKept(record, today);
    return input ? [[id, input] as const] : [];
  }));
}
