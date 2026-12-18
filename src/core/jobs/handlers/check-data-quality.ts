import { addDays, plainDate } from "@/core/finance";
import type { CorporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import type { DataQualityRepository } from "@/core/db/repositories/data-quality";
import type { FinancialStatementsRepository } from "@/core/db/repositories/financial-statements";
import type { PricesRepository } from "@/core/db/repositories/prices";
import { checkPrices, checkStatements } from "@/core/marketdata/quality";
import { PermanentJobError, type JobHandler } from "../runner";

export const CHECK_DATA_QUALITY_JOB = "check-data-quality";
/** Prices are checked over the last two years. */
export const QUALITY_PRICE_DAYS = 730;

/**
 * Daily job (issue #172): re-runs the market data checks for every active
 * security with prices or statements and keeps `data_quality_issues` current.
 * No provider calls. Each security is its own step.
 */
export function checkDataQualityHandler(deps: {
  quality: Pick<DataQualityRepository, "reconcile" | "securitiesWithData" | "resolveAllExcept">;
  prices: Pick<PricesRepository, "closesBetween">;
  actions: Pick<CorporateActionsRepository, "listForSecurities">;
  statements: Pick<FinancialStatementsRepository, "listForSecurity">;
  now?: () => Date;
}): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError("check-data-quality payload needs a day (YYYY-MM-DD)");
    const day = plainDate(payload.day);
    const now = deps.now?.() ?? new Date();
    const ids = await deps.quality.securitiesWithData();
    let opened = 0;
    let resolved = 0;
    for (const id of ids) {
      const result = await ctx.step(id, async () => {
        const [closes, actions, statements] = await Promise.all([
          deps.prices.closesBetween([id], addDays(day, -QUALITY_PRICE_DAYS), day),
          deps.actions.listForSecurities([id]),
          deps.statements.listForSecurity(id),
        ]);
        // One close per day (the store's choice when providers overlap).
        const series = [...new Map(closes.map((c) => [c.date, c])).values()].sort((a, b) => (a.date < b.date ? -1 : 1));
        const splits = actions.filter((a) => a.type === "split").map((a) => a.exDate);
        return deps.quality.reconcile(id, [...checkPrices(id, series, splits), ...checkStatements(id, statements)], now);
      });
      opened += result.opened;
      resolved += result.resolved;
    }
    resolved += await deps.quality.resolveAllExcept(ids, now);
    return { day, securities: ids.length, opened, resolved };
  };
}
