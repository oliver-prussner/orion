import { and, asc, desc, eq, isNull, lte, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { plainDate, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import {
  explorerForPredictions,
  predictionsFromVersion,
  type ExpectedReturnPrediction,
  type FundamentalsOutcome,
  type FundamentalsPrediction,
  type PredictionKind,
  type ResolutionRule,
  type ResolutionOutcome,
  type ScenarioPrediction,
} from "@/core/predictions";
import type { ExplorerInputs, ExplorerOutputs } from "@/core/valuation/explorer-inputs";
import type { ValuationInputs, ValuationOutputs } from "@/core/valuation/inputs";
import * as schema from "../schema";
import { auditLog, exchanges, predictionResolutions, predictions, securities, valuationVersions } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface StoredPrediction {
  readonly id: string;
  readonly securityId: string;
  readonly ticker: string;
  readonly exchangeCode: string;
  readonly kind: PredictionKind;
  readonly valuationVersionId: string;
  readonly valuationVersionNumber: number;
  readonly horizonYears: number;
  readonly madeOn: PlainDate;
  readonly knownAt: Date;
  readonly resolvesOn: PlainDate;
  readonly statement: string;
  readonly prediction: ScenarioPrediction | FundamentalsPrediction | ExpectedReturnPrediction;
  readonly resolutionRule: ResolutionRule;
  readonly riskTier: string | null;
  /** The valuation method of the version that made the prediction. */
  readonly valuationMethod: "dcf" | "risked_nav";
  readonly resolution: {
    readonly resolvedOn: PlainDate;
    readonly outcome: ResolutionOutcome | FundamentalsOutcome;
    readonly brierScore: Decimal | null;
    readonly error: Decimal | null;
    readonly recordedAt: Date;
  } | null;
}

export interface NewResolution {
  readonly resolvedOn: PlainDate;
  readonly outcome: ResolutionOutcome | FundamentalsOutcome;
  readonly brierScore: Decimal | null;
  readonly error: Decimal | null;
}

const snapshot = (row: object) => JSON.parse(JSON.stringify(row)) as Record<string, unknown>;

/**
 * The predictions ledger for one user (issue #196). Every query filters by
 * `userId` (CLAUDE.md §4). Predictions are read from valuation versions, so
 * syncing is idempotent; rows and resolutions are immutable.
 */
export function predictionsRepository(db: Database, userId: string) {
  const select = () =>
    db
      .select({ p: predictions, r: predictionResolutions, ticker: securities.ticker, exchangeCode: exchanges.code, method: valuationVersions.method, versionNumber: valuationVersions.versionNumber })
      .from(predictions)
      .innerJoin(valuationVersions, eq(predictions.valuationVersionId, valuationVersions.id))
      .innerJoin(securities, eq(predictions.securityId, securities.id))
      .innerJoin(exchanges, eq(securities.exchangeId, exchanges.id))
      .leftJoin(predictionResolutions, eq(predictionResolutions.predictionId, predictions.id));

  type Row = Awaited<ReturnType<ReturnType<typeof select>["execute"]>>[number];
  const toStored = ({ p, r, ticker, exchangeCode, method, versionNumber }: Row): StoredPrediction => ({
    id: p.id,
    securityId: p.securityId,
    ticker,
    exchangeCode,
    kind: p.kind,
    valuationVersionId: p.valuationVersionId,
    valuationVersionNumber: versionNumber,
    horizonYears: p.horizonYears,
    madeOn: plainDate(p.madeOn),
    knownAt: p.knownAt,
    resolvesOn: plainDate(p.resolvesOn),
    statement: p.statement,
    prediction: p.prediction as StoredPrediction["prediction"],
    resolutionRule: p.resolutionRule as StoredPrediction["resolutionRule"],
    riskTier: p.riskTier,
    valuationMethod: method,
    resolution: r
      ? {
          resolvedOn: plainDate(r.resolvedOn),
          outcome: r.outcome as ResolutionOutcome | FundamentalsOutcome,
          brierScore: r.brierScore === null ? null : toDecimal(r.brierScore),
          error: r.error === null ? null : toDecimal(r.error),
          recordedAt: r.recordedAt,
        }
      : null,
  });

  return {
    /** Adds the predictions of every valuation version that has none yet; returns how many were added. */
    async syncFromValuations(): Promise<number> {
      const versions = await db
        .select({
          id: valuationVersions.id,
          securityId: valuationVersions.securityId,
          versionNumber: valuationVersions.versionNumber,
          asOf: valuationVersions.asOf,
          createdAt: valuationVersions.createdAt,
          currency: valuationVersions.currency,
          method: valuationVersions.method,
          inputs: valuationVersions.inputs,
          outputs: valuationVersions.outputs,
        })
        .from(valuationVersions)
        .where(
          and(
            eq(valuationVersions.userId, userId),
            sql`not exists (select 1 from ${predictions} p where p.valuation_version_id = ${valuationVersions.id})`,
          ),
        );
      const rows = versions.flatMap((v) =>
        predictionsFromVersion(
          v.method === "risked_nav"
            ? explorerForPredictions({ ...v, asOf: plainDate(v.asOf), inputs: v.inputs as ExplorerInputs, outputs: v.outputs as ExplorerOutputs })
            : { ...v, asOf: plainDate(v.asOf), inputs: v.inputs as ValuationInputs, outputs: v.outputs as ValuationOutputs },
        ),
      );
      if (rows.length === 0) return 0;
      return db.transaction(async (tx) => {
        const inserted = await tx
          .insert(predictions)
          .values(rows.map((p) => ({ ...p, userId })))
          .onConflictDoNothing()
          .returning({ id: predictions.id, valuationVersionId: predictions.valuationVersionId, kind: predictions.kind, horizonYears: predictions.horizonYears });
        if (inserted.length > 0) {
          await tx.insert(auditLog).values({
            userId,
            actor: "system",
            action: "create",
            entityType: "predictions",
            after: { predictions: snapshot(inserted) },
            context: "predictions ledger: read from valuation versions",
          });
        }
        return inserted.length;
      });
    },

    /** Predictions without a resolution whose date has come, oldest first. */
    async due(today: PlainDate): Promise<StoredPrediction[]> {
      const rows = await select()
        .where(and(eq(predictions.userId, userId), isNull(predictionResolutions.id), lte(predictions.resolvesOn, today)))
        .orderBy(asc(predictions.resolvesOn));
      return rows.map(toStored);
    },

    async recordResolution(predictionId: string, r: NewResolution): Promise<void> {
      await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(predictionResolutions)
          .values({
            userId,
            predictionId,
            resolvedOn: r.resolvedOn,
            outcome: r.outcome,
            brierScore: r.brierScore?.toString() ?? null,
            error: r.error?.toString() ?? null,
          })
          .returning();
        await tx.insert(auditLog).values({
          userId,
          actor: "system",
          action: "create",
          entityType: "prediction_resolutions",
          entityId: row!.id,
          after: snapshot(row!),
          context: "predictions ledger: resolved from stored prices or reported results",
        });
      });
    },

    /** The ledger, newest first, optionally for one security. */
    async list(securityId?: string): Promise<StoredPrediction[]> {
      const rows = await select()
        .where(securityId ? and(eq(predictions.userId, userId), eq(predictions.securityId, securityId)) : eq(predictions.userId, userId))
        .orderBy(desc(predictions.madeOn), asc(predictions.kind), asc(predictions.horizonYears));
      return rows.map(toStored);
    },
  };
}

export type PredictionsRepository = ReturnType<typeof predictionsRepository>;

/** Server job only: users who have valuation versions, so their ledgers need syncing and resolving. */
export async function usersWithValuations(db: Database): Promise<string[]> {
  const rows = await db.selectDistinct({ userId: valuationVersions.userId }).from(valuationVersions);
  return rows.map((r) => r.userId);
}
