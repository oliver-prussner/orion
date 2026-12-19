import type { FinancialStatementsRepository } from "@/core/db/repositories/financial-statements";
import type { MetricValue } from "@/core/finance";
import { figuresFromStatements, type CompanyFigures } from "@/core/statements/figures";
import type { ComparisonDataSource } from "./build-comparison";

export { chooseProvider, figuresFromStatements } from "@/core/statements/figures";

/** Reads comparison figures from the financial-statements store through the shared figures service. */

export function statementsDataSource(repo: Pick<FinancialStatementsRepository, "listForSecurity">): ComparisonDataSource {
  const cache = new Map<string, Promise<CompanyFigures>>();
  const figures = (securityId: string) => {
    let f = cache.get(securityId);
    if (!f) {
      f = repo.listForSecurity(securityId, { periodLength: "annual" }).then(figuresFromStatements);
      cache.set(securityId, f);
    }
    return f;
  };
  return {
    async periods(securityId) {
      return (await figures(securityId)).periods;
    },
    async metrics(securityId, period) {
      const { ratios } = await figures(securityId);
      const values = new Map<string, MetricValue>();
      for (const r of ratios) {
        if (r.fiscalPeriodEnd !== period.periodEnd) continue;
        values.set(r.metric, r.value === null ? { value: null, reason: r.reason ?? "Not available" } : { value: r.value });
      }
      return values;
    },
  };
}
