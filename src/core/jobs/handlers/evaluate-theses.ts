import type { SharedEventsRepository } from "@/core/db/repositories/events";
import type { FinancialStatementsRepository } from "@/core/db/repositories/financial-statements";
import type { PricesRepository } from "@/core/db/repositories/prices";
import type { ThesisChecksRepository, ThesisEvaluationTarget } from "@/core/db/repositories/thesis-checks";
import type { CredibilityRepository } from "@/core/db/repositories/credibility";
import { dateInTimeZone, toDecimal, type PlainDate } from "@/core/finance";
import { ASIC_SHORTS_PROVIDER_ID } from "@/core/marketdata";
import { companyStatements } from "@/core/statements/figures";
import { changed, evaluatePillars, latestMetricValues } from "@/core/theses/evaluate";
import { readPillars } from "@/core/theses/structure";
import type { JobHandler } from "../runner";

export const EVALUATE_THESES_JOB = "evaluate-theses";

/**
 * Daily job (issue #191): evaluates the metric indicators of every current
 * thesis against the latest stored annual statements and closes, and records a
 * check when something changed. Short position indicators read the newest
 * ASIC short position event (#199), which is recorded whenever the share moves
 * 1 point or crosses 5% or 10%. No provider calls. Each thesis is its own step.
 */
export function evaluateThesesHandler(deps: {
  targets: () => Promise<ThesisEvaluationTarget[]>;
  checksFor: (userId: string) => Pick<ThesisChecksRepository, "latest" | "record">;
  statements: Pick<FinancialStatementsRepository, "listForSecurity">;
  prices: Pick<PricesRepository, "latestCloses">;
  events?: Pick<SharedEventsRepository, "latestBySecurity">;
  /** Management credibility per user (issue #254), for the "promises kept" indicator. */
  credibilityFor?: (userId: string) => Pick<CredibilityRepository, "scores">;
  today?: () => PlainDate;
}): JobHandler {
  return async (ctx) => {
    const targets = await deps.targets();
    let recorded = 0;
    for (const t of targets) {
      recorded += await ctx.step(t.thesisId, async () => {
        const today = deps.today ? deps.today() : dateInTimeZone(new Date(), "Australia/Sydney");
        const [statements, closes, shorts, ledger] = await Promise.all([
          deps.statements.listForSecurity(t.securityId, { periodLength: "annual" }),
          deps.prices.latestCloses([t.securityId]),
          deps.events?.latestBySecurity(ASIC_SHORTS_PROVIDER_ID, "short_position", [t.securityId]),
          deps.credibilityFor?.(t.userId).scores([t.securityId], today),
        ]);
        const hitRate = ledger?.get(t.securityId)?.hitRatePercent ?? null;
        const close = closes.get(t.securityId);
        const short = shorts?.get(t.securityId);
        const percent = typeof short?.details.percent === "string" ? short.details.percent : null;
        const values = latestMetricValues(
          companyStatements(statements),
          close ? { value: close.close, date: close.date } : null,
          short && percent ? { percent: toDecimal(percent), date: short.occurredOn } : null,
          hitRate ? { percent: hitRate, asOf: today } : null,
        );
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
