import { and, asc, desc, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { currency, plainDate, toDecimal, type CurrencyCode, type ForecastPoint, type ForecastScenario, type PlainDate } from "@/core/finance";
import * as schema from "../schema";
import { auditLog, retrospectives, valuationForecasts, valuationVersions } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface Retrospective {
  readonly id: string;
  readonly securityId: string;
  readonly decisionId: string | null;
  readonly valuationVersionId: string | null;
  readonly writtenOn: PlainDate;
  readonly wentRight: string | null;
  readonly wentWrong: string | null;
  readonly failedAssumptions: string | null;
  readonly lessons: string;
  readonly createdAt: Date;
}

export interface NewRetrospective {
  readonly securityId: string;
  readonly decisionId?: string | null;
  readonly valuationVersionId?: string | null;
  readonly writtenOn: PlainDate;
  readonly wentRight?: string | null;
  readonly wentWrong?: string | null;
  readonly failedAssumptions?: string | null;
  readonly lessons: string;
}

/** One valuation version's stored yearly forecasts, for comparison with outcomes. */
export interface VersionForecasts {
  readonly versionId: string;
  readonly versionNumber: number;
  readonly savedAt: Date;
  readonly method: string;
  readonly asOf: PlainDate;
  readonly currency: CurrencyCode;
  readonly forecasts: readonly ForecastPoint[];
}

export class RetrospectiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RetrospectiveError";
  }
}

const blankToNull = (v: string | null | undefined) => (v?.trim() ? v.trim() : null);

/**
 * Retrospectives and the lessons log (roadmap C5, issue #98). A permanent
 * record: written once, never changed. Also reads the forecasts each valuation
 * version stored, so they can be checked against outcomes.
 */
export function retrospectivesRepository(db: Database, userId: string) {
  async function readForecasts(securityId?: string): Promise<Map<string, VersionForecasts[]>> {
    const rows = await db
      .select({ version: valuationVersions, forecast: valuationForecasts })
      .from(valuationVersions)
      .innerJoin(valuationForecasts, eq(valuationForecasts.versionId, valuationVersions.id))
      .where(and(eq(valuationVersions.userId, userId), securityId ? eq(valuationVersions.securityId, securityId) : undefined))
      .orderBy(desc(valuationVersions.versionNumber), asc(valuationForecasts.year), asc(valuationForecasts.metric));
    const bySecurity = new Map<string, VersionForecasts[]>();
    const points = new Map<string, ForecastPoint[]>();
    for (const { version, forecast } of rows) {
      let forecasts = points.get(version.id);
      if (!forecasts) {
        forecasts = [];
        points.set(version.id, forecasts);
        const v: VersionForecasts = { versionId: version.id, versionNumber: version.versionNumber, savedAt: version.createdAt, method: version.method, asOf: plainDate(version.asOf), currency: currency(version.currency), forecasts };
        bySecurity.set(version.securityId, [...(bySecurity.get(version.securityId) ?? []), v]);
      }
      forecasts.push({ fiscalPeriod: forecast.fiscalPeriod, metric: forecast.metric, scenario: forecast.scenario as ForecastScenario, value: toDecimal(forecast.value) });
    }
    return bySecurity;
  }

  return {
    async write(input: NewRetrospective): Promise<Retrospective> {
      const lessons = input.lessons.trim();
      if (!lessons) throw new RetrospectiveError("Write the lessons.");
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(retrospectives)
          .values({
            userId,
            securityId: input.securityId,
            decisionId: input.decisionId ?? null,
            valuationVersionId: input.valuationVersionId ?? null,
            writtenOn: input.writtenOn,
            wentRight: blankToNull(input.wentRight),
            wentWrong: blankToNull(input.wentWrong),
            failedAssumptions: blankToNull(input.failedAssumptions),
            lessons,
          })
          .returning();
        await tx.insert(auditLog).values({
          userId,
          actor: "user",
          action: "create",
          entityType: "retrospectives",
          entityId: row!.id,
          after: { securityId: row!.securityId, decisionId: row!.decisionId, valuationVersionId: row!.valuationVersionId, writtenOn: row!.writtenOn },
        });
        return toRetrospective(row!);
      });
    },

    /** Retrospectives on one security, newest first. */
    async listForSecurity(securityId: string): Promise<Retrospective[]> {
      const rows = await db
        .select()
        .from(retrospectives)
        .where(and(eq(retrospectives.userId, userId), eq(retrospectives.securityId, securityId)))
        .orderBy(desc(retrospectives.writtenOn), desc(retrospectives.createdAt));
      return rows.map(toRetrospective);
    },

    /** Every retrospective, newest first. */
    async listAll(): Promise<Retrospective[]> {
      const rows = await db.select().from(retrospectives).where(eq(retrospectives.userId, userId)).orderBy(desc(retrospectives.writtenOn), desc(retrospectives.createdAt));
      return rows.map(toRetrospective);
    },

    /** Stored forecasts of every valuation version of a security, newest version first. */
    async forecastsForSecurity(securityId: string): Promise<VersionForecasts[]> {
      return (await readForecasts(securityId)).get(securityId) ?? [];
    },

    /** The same for every valued security in one read, by security id. */
    async forecastsBySecurity(): Promise<Map<string, VersionForecasts[]>> {
      return readForecasts();
    },
  };
}

function toRetrospective(r: typeof retrospectives.$inferSelect): Retrospective {
  return {
    id: r.id,
    securityId: r.securityId,
    decisionId: r.decisionId,
    valuationVersionId: r.valuationVersionId,
    writtenOn: plainDate(r.writtenOn),
    wentRight: r.wentRight,
    wentWrong: r.wentWrong,
    failedAssumptions: r.failedAssumptions,
    lessons: r.lessons,
    createdAt: r.createdAt,
  };
}

export type RetrospectivesRepository = ReturnType<typeof retrospectivesRepository>;
