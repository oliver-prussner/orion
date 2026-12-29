/**
 * Which of SEC's two revenue tags is a company's total revenue (D-078)? Many
 * companies file both: "Revenues" and "RevenueFromContractWithCustomer...",
 * which leaves out rent, interest and trading gains. Where a company also
 * states its total costs and its operating income, those two add up to the
 * true total, so they settle which tag to trust. Skipped in normal test runs;
 * the "Backtest" workflow runs it by hand. Prints counts only, never a company.
 */
import { describe, expect, it } from "vitest";
import type { Decimal } from "@/core/finance";
import { fetchSecFrame, InMemoryRawResponseStore } from "@/core/marketdata";
import { userAgent } from "./sec-frames";

const TOTAL = "Revenues";
const CONTRACT = "RevenueFromContractWithCustomerExcludingAssessedTax";
const CONTRACT_WITH_TAX = "RevenueFromContractWithCustomerIncludingAssessedTax";
const YEARS = [2023, 2024, 2025];

const near = (a: Decimal, b: Decimal) => a.minus(b).abs().lessThanOrEqualTo(b.abs().times("0.01"));

describe.skipIf(!process.env.RUN_REVENUE_TAGS)("SEC revenue tags", () => {
  it("counts which tag matches operating income plus total costs", { timeout: 600_000 }, async () => {
    const store = new InMemoryRawResponseStore();
    for (const year of YEARS) {
      const frame = async (concept: string) => {
        const { data } = await fetchSecFrame({ store, userAgent }, concept, "USD", `CY${year}`);
        await new Promise((resolve) => setTimeout(resolve, 150)); // SEC limit: 10 requests a second.
        return new Map(data.rows.map((r) => [r.cik, r]));
      };
      const total = await frame(TOTAL);
      const contract = await frame(CONTRACT);
      const withTax = await frame(CONTRACT_WITH_TAX);
      const costs = await frame("CostsAndExpenses");
      const operating = await frame("OperatingIncomeLoss");

      const only = [...withTax.keys()].filter((cik) => !total.has(cik) && !contract.has(cik)).length;
      const both = [...total.values()].filter((t) => t.value.greaterThan(0) && contract.get(t.cik)?.end === t.end);
      console.log(`CY${year}: ${total.size} with ${TOTAL}, ${contract.size} with contract revenue, ${both.length} with both for the same year, ${only} only with contract revenue including tax.`);
      const buckets: [string, (ratio: Decimal) => boolean][] = [
        ["contract under half of total", (r) => r.lessThan("0.5")],
        ["contract 50-80% of total", (r) => r.gte("0.5") && r.lessThan("0.8")],
        ["contract 80-98% of total", (r) => r.gte("0.8") && r.lessThan("0.98")],
        ["within 2%", (r) => r.gte("0.98") && r.lte("1.02")],
        ["contract 2-25% above total", (r) => r.greaterThan("1.02") && r.lte("1.25")],
        ["contract over 25% above total", (r) => r.greaterThan("1.25")],
      ];
      for (const [label, fits] of buckets) {
        const rows = both.filter((t) => fits(contract.get(t.cik)!.value.dividedBy(t.value)));
        let checked = 0;
        let totalRight = 0;
        let contractRight = 0;
        for (const t of rows) {
          const cost = costs.get(t.cik);
          const income = operating.get(t.cik);
          if (!cost || !income || cost.end !== t.end || income.end !== t.end) continue;
          checked += 1;
          const sum = cost.value.plus(income.value);
          if (near(t.value, sum)) totalRight += 1;
          if (near(contract.get(t.cik)!.value, sum)) contractRight += 1;
        }
        console.log(`  ${label}: ${rows.length} companies; ${checked} can be checked: ${TOTAL} right ${totalRight}, contract revenue right ${contractRight}`);
      }
      expect(both.length).toBeGreaterThan(0);
    }
  });
});
