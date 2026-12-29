import { and, desc, eq, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { storeInputs, storePillars, storeVerdict, toDecimal, type ConfidenceGrade, type Decimal, type OpportunityVerdict, type ScoreInputs, type ScoreKind, type ScoreResult, type StoredInput, type StoredPillar, type StoredVerdict } from "@/core/finance";
import * as schema from "../schema";
import { auditLog, scoreRuns, securities } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** A stored score run, with numbers back as decimals. */
export interface ScoreRun {
  readonly id: string;
  readonly securityId: string;
  readonly kind: ScoreKind;
  readonly templateId: string;
  readonly templateVersion: number;
  readonly asOf: string;
  readonly total: Decimal | null;
  readonly rawTotal: Decimal;
  readonly low: Decimal;
  readonly high: Decimal;
  readonly grade: ConfidenceGrade;
  readonly coverage: Decimal;
  readonly strongest: string;
  readonly weakest: string;
  readonly inputs: Record<string, StoredInput>;
  readonly pillars: StoredPillar[];
  readonly missing: string[];
  readonly verdict: StoredVerdict | null;
  readonly trigger: string;
  readonly createdAt: Date;
}

export class ScoreRunError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScoreRunError";
  }
}

function toRun(r: typeof scoreRuns.$inferSelect): ScoreRun {
  return {
    id: r.id,
    securityId: r.securityId,
    kind: r.kind,
    templateId: r.templateId,
    templateVersion: r.templateVersion,
    asOf: r.asOf,
    total: r.total === null ? null : toDecimal(r.total),
    rawTotal: toDecimal(r.rawTotal),
    low: toDecimal(r.low),
    high: toDecimal(r.high),
    grade: r.grade as ConfidenceGrade,
    coverage: toDecimal(r.coverage),
    strongest: r.strongest,
    weakest: r.weakest,
    inputs: r.inputs as Record<string, StoredInput>,
    pillars: r.pillars as StoredPillar[],
    missing: r.missing as string[],
    verdict: (r.verdict as StoredVerdict | null) ?? null,
    trigger: r.trigger,
    createdAt: r.createdAt,
  };
}

const oneDp = (d: Decimal) => d.toDecimalPlaces(1).toString();

interface Scored {
  readonly result: ScoreResult;
  readonly inputs: ScoreInputs;
  readonly verdict?: OpportunityVerdict;
}

/** What a run stores of a score, rounded as it is shown. */
function storedScore({ result, inputs, verdict }: Scored) {
  return {
    kind: result.kind,
    templateId: result.templateId,
    templateVersion: result.templateVersion,
    asOf: result.asOf,
    total: result.total === null ? null : oneDp(result.total),
    rawTotal: oneDp(result.rawTotal),
    low: oneDp(result.low),
    high: oneDp(result.high),
    grade: result.grade,
    coverage: result.coverage.toDecimalPlaces(4).toString(),
    strongest: result.strongest,
    weakest: result.weakest,
    inputs: storeInputs(inputs),
    pillars: storePillars(result),
    missing: [...result.missing],
    verdict: verdict ? storeVerdict(verdict) : null,
  };
}

/** A score as a run would hold it, with nothing saved: for showing what a draft would give (D-096). */
export function unsavedRun(securityId: string, scored: Scored): ScoreRun {
  return toRun({ ...storedScore(scored), id: "", userId: "", securityId, trigger: "draft", createdAt: new Date(0) });
}

/**
 * Score runs (D-041). Append-only: `record` adds a run and the newest run per
 * company and kind is current. Every query filters by the user.
 */
export function scoreRunsRepository(db: Database, userId: string) {
  return {
    async record(args: { securityId: string; result: ScoreResult; inputs: ScoreInputs; verdict?: OpportunityVerdict; trigger: string }): Promise<ScoreRun> {
      const { securityId, result, inputs, verdict, trigger } = args;
      if (result.kind === "quality" && verdict) throw new ScoreRunError("A quality score has no opportunity verdict.");
      const [sec] = await db.select({ id: securities.id }).from(securities).where(eq(securities.id, securityId));
      if (!sec) throw new ScoreRunError("Unknown security.");
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(scoreRuns)
          .values({
            userId,
            securityId,
            ...storedScore({ result, inputs, verdict }),
            trigger,
          })
          .returning();
        await tx.insert(auditLog).values({
          userId,
          actor: trigger === "user" ? "user" : "system",
          action: "create",
          entityType: "score_runs",
          entityId: row!.id,
          after: { securityId, kind: result.kind, templateId: result.templateId, templateVersion: result.templateVersion, asOf: result.asOf, total: row!.total, grade: result.grade },
        });
        return toRun(row!);
      });
    },

    async get(id: string): Promise<ScoreRun | null> {
      const [row] = await db.select().from(scoreRuns).where(and(eq(scoreRuns.userId, userId), eq(scoreRuns.id, id)));
      return row ? toRun(row) : null;
    },

    /** Runs for one company and kind, newest first. */
    async history(securityId: string, kind: ScoreKind, limit = 20): Promise<ScoreRun[]> {
      const rows = await db
        .select()
        .from(scoreRuns)
        .where(and(eq(scoreRuns.userId, userId), eq(scoreRuns.securityId, securityId), eq(scoreRuns.kind, kind)))
        .orderBy(desc(scoreRuns.createdAt), desc(scoreRuns.id))
        .limit(limit);
      return rows.map(toRun);
    },

    /** Current (newest) run of each kind for every company the user has scored (connector tools, #249 follow-up). */
    async latestAll(): Promise<Map<string, { quality?: ScoreRun; opportunity?: ScoreRun }>> {
      const out = new Map<string, { quality?: ScoreRun; opportunity?: ScoreRun }>();
      const rows = await db.select().from(scoreRuns).where(eq(scoreRuns.userId, userId)).orderBy(desc(scoreRuns.createdAt), desc(scoreRuns.id));
      for (const row of rows) {
        const entry = out.get(row.securityId) ?? {};
        if (!entry[row.kind]) entry[row.kind] = toRun(row);
        out.set(row.securityId, entry);
      }
      return out;
    },

    /** Current (newest) run of each kind for each company; companies with none are absent. */
    async latestBySecurity(securityIds: readonly string[]): Promise<Map<string, { quality?: ScoreRun; opportunity?: ScoreRun }>> {
      const out = new Map<string, { quality?: ScoreRun; opportunity?: ScoreRun }>();
      if (securityIds.length === 0) return out;
      const rows = await db
        .select()
        .from(scoreRuns)
        .where(and(eq(scoreRuns.userId, userId), inArray(scoreRuns.securityId, [...securityIds])))
        .orderBy(desc(scoreRuns.createdAt), desc(scoreRuns.id));
      for (const row of rows) {
        const entry = out.get(row.securityId) ?? {};
        if (!entry[row.kind]) entry[row.kind] = toRun(row);
        out.set(row.securityId, entry);
      }
      return out;
    },
  };
}

export type ScoreRunsRepository = ReturnType<typeof scoreRunsRepository>;
