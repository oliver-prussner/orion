import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { pricesRepository } from "@/core/db/repositories/prices";
import { researchRepository } from "@/core/db/repositories/research";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import type * as schema from "@/core/db/schema";
import type { PlainDate } from "@/core/finance";
import type { DiscoveryEvidence } from "@/core/research/discovery-evidence";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** What each "Found by Orion" candidate already has (price, scores, research, valuation, bear case). */
export async function loadFoundEvidence(db: Database, userId: string, securityIds: readonly string[], today: PlainDate): Promise<Map<string, DiscoveryEvidence>> {
  const ids = [...new Set(securityIds)];
  if (ids.length === 0) return new Map();
  const bearCases = bearCasesRepository(db, userId);
  const [closes, scores, research, valuations, bears] = await Promise.all([
    pricesRepository(db).latestCloses(ids),
    scoreRunsRepository(db, userId).latestBySecurity(ids),
    researchRepository(db, userId).statusBySecurity(ids, today),
    valuationsRepository(db, userId).latestIntrinsicValues(ids),
    Promise.all(ids.map(async (id) => [id, (await bearCases.latestPublished(id)) !== null] as const)),
  ]);
  const hasBear = new Map(bears);
  return new Map(
    ids.map((id) => {
      const s = scores.get(id);
      const r = research.get(id)?.status ?? "none";
      return [
        id,
        {
          hasPrice: closes.has(id),
          qualityScore: s?.quality?.total != null,
          research: r === "published" || r === "review_due" ? "published" : r === "draft" ? "draft" : "none",
          valuation: valuations.has(id),
          bearCase: hasBear.get(id) ?? false,
          opportunityScore: s?.opportunity?.total != null,
        },
      ];
    }),
  );
}
