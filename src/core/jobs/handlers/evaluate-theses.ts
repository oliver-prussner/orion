import type { FinancialStatementsRepository } from "@/core/db/repositories/financial-statements";
import type { PricesRepository } from "@/core/db/repositories/prices";
import type { ThesisChecksRepository, ThesisEvaluationTarget } from "@/core/db/repositories/thesis-checks";
import { changed, evaluatePillars, latestMetricValues } from "@/core/theses/evaluate";
import { readPillars } from "@/core/theses/structure";
import type { JobHandler } from "../runner";

export const EVALUATE_THESES_JOB = "evaluate-theses";

/**
 * Daily job (issue #191): evaluates the metric indicators of every current
 * thesis against the latest stored annual statements and closes, and records a
 * check when something changed. No provider calls. Each thesis is its own step.
 */
export function evaluateThesesHandler(deps: {
  targets: () => Promise<ThesisEvaluationTarget[]>;
  checksFor: (userId: string) => Pick<ThesisChecksRepository, "latest" | "record">;
  statements: Pick<FinancialStatementsRepository, "listForSecurity">;
  prices: Pick<PricesRepository, "latestCloses">;
}): JobHandler {
  return async (ctx) => {
    const targets = await deps.targets();
    let recorded = 0;
    for (const t of targets) {
      recorded += await ctx.step(t.thesisId, async () => {
        const [statements, closes] = await Promise.all([deps.statements.listForSecurity(t.securityId, { periodLength: "annual" }), deps.prices.latestCloses([t.securityId])]);
        const close = closes.get(t.securityId);
        const values = latestMetricValues(statements, close ? { value: close.close, date: close.date } : null);
        const checks = deps.checksFor(t.userId);
        const previous = (await checks.latest([t.thesisId])).get(t.thesisId);
        const fresh = evaluatePillars(readPillars(t.pillars), values).filter((r) => changed(r, previous?.get(r.indicatorKey)));
        await checks.record(fresh.map((r) => ({ thesisId: t.thesisId, ...r })));
        return fresh.length;
      });
    }
    return { theses: targets.length, recorded };
  };
}
