import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { predictionsRepository, type StoredPrediction } from "@/core/db/repositories/predictions";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import type * as schema from "@/core/db/schema";
import { correctedVersions } from "./corrections";
import type { FundamentalsPrediction, ScenarioPrediction } from "./from-valuation";
import { buildTrackRecord, type TrackRecordGroup, type TrackRecordRow } from "./track-record";

/**
 * Reads the predictions ledger into the track record (shared by the research
 * scorecard and the valuation screen, which may not import each other).
 */
export function trackRecordRows(predictions: readonly StoredPrediction[], sectors: ReadonlyMap<string, string>): TrackRecordRow[] {
  return predictions.map((p) => {
    const basis = p.kind === "expected_return" ? null : p.resolutionRule.rule === "scenario_fundamentals" ? "fundamentals" : "price";
    const nearest = p.resolution?.outcome.nearestScenario;
    return {
      method: p.valuationMethod,
      sector: sectors.get(p.securityId) ?? null,
      kind: p.kind,
      resolved: p.resolution !== null,
      error: p.resolution?.error ?? null,
      brierScore: p.resolution?.brierScore ?? null,
      basis,
      events:
        basis === "fundamentals" && nearest
          ? (p.prediction as ScenarioPrediction | FundamentalsPrediction).scenarios.map((s) => ({ probability: s.probability, happened: s.name === nearest }))
          : [],
    };
  });
}

/** Predictions of versions that were corrected within days, by version id (D-062): shown in the ledger, never scored. */
export function correctedPredictions(predictions: readonly StoredPrediction[]): Map<string, number> {
  return correctedVersions(
    predictions.map((p) => ({ versionId: p.valuationVersionId, securityId: p.securityId, method: p.valuationMethod, versionNumber: p.valuationVersionNumber, savedAt: p.knownAt })),
  );
}

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export async function loadTrackRecord(db: Database, userId: string): Promise<TrackRecordGroup[]> {
  const all = await predictionsRepository(db, userId).list();
  const corrected = correctedPredictions(all);
  const predictions = all.filter((p) => !corrected.has(p.valuationVersionId));
  const sectors = await sectorsRepository(db, userId).forSecurities([...new Set(predictions.map((p) => p.securityId))]);
  return buildTrackRecord(trackRecordRows(predictions, sectors));
}
