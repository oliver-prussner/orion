import { describe, expect, it } from "vitest";
import type { StoredFinancialStatement } from "@/core/db/repositories/financial-statements";
import { plainDate, toDecimal } from "@/core/finance";
import { chooseProvider, figuresFromStatements, statementsDataSource } from "./statements-data-source";

// Made-up statements; figures are in thousands (unit 1000).
function income(end: string, revenue: string, cost: string, opts: { provider?: string; standard?: StoredFinancialStatement["accountingStandard"]; retrieved?: string } = {}): StoredFinancialStatement {
  return {
    id: `${opts.provider ?? "sec"}-${end}`,
    securityId: "s1",
    type: "income",
    fiscalPeriod: `FY${end.slice(0, 4)}`,
    periodStart: plainDate(`${Number(end.slice(0, 4)) - 1}${end.slice(4)}`),
    periodEnd: plainDate(end),
    periodLength: "annual",
    accountingStandard: opts.standard ?? "us_gaap",
    currency: "USD",
    unit: toDecimal(1000),
    provider: (opts.provider ?? "sec_edgar") as StoredFinancialStatement["provider"],
    licence: "public" as StoredFinancialStatement["licence"],
    retrievedAt: new Date(opts.retrieved ?? "2026-12-16T00:00:00Z"),
    knownAt: new Date(opts.retrieved ?? "2026-12-16T00:00:00Z"),
    lineItems: [
      { label: "Revenues", code: "revenue", value: toDecimal(revenue) },
      { label: "Cost of revenue", code: "cost_of_revenue", value: toDecimal(cost) },
    ],
  };
}

describe("figuresFromStatements", () => {
  it("turns annual statements into periods and ratios (hand-checked)", () => {
    const f = figuresFromStatements([income("2024-12-31", "800", "500"), income("2025-12-31", "1000", "600")]);
    expect(f.periods.map((p) => [p.periodEnd, p.label, p.standard, p.currency])).toEqual([
      ["2024-12-31", "FY2024", "US GAAP", "USD"],
      ["2025-12-31", "FY2025", "US GAAP", "USD"],
    ]);
    const latest = f.ratios.filter((r) => r.fiscalPeriodEnd === "2025-12-31");
    // Gross margin (1000 - 600) / 1000 = 0.4; revenue growth 1000 / 800 - 1 = 0.25.
    expect(latest.find((r) => r.metric === "gross_margin")!.value!.toString()).toBe("0.4");
    expect(latest.find((r) => r.metric === "revenue_growth")!.value!.toString()).toBe("0.25");
  });
});

describe("chooseProvider", () => {
  it("uses the provider with the most periods, then the latest retrieval, never mixing", () => {
    const a = [income("2024-12-31", "1", "0", { provider: "a" }), income("2025-12-31", "1", "0", { provider: "a" })];
    const b = [income("2025-12-31", "1", "0", { provider: "b", retrieved: "2026-12-17T00:00:00Z" })];
    expect(chooseProvider([...a, ...b]).map((s) => s.provider)).toEqual(["a", "a"]);
    const c = [income("2025-12-31", "1", "0", { provider: "c", retrieved: "2026-12-18T00:00:00Z" })];
    expect(chooseProvider([...b, ...c]).map((s) => s.provider)).toEqual(["c"]);
  });
});

describe("statementsDataSource", () => {
  it("returns metric values for a period, with reasons for missing ones, reading the store once per company", async () => {
    let calls = 0;
    const source = statementsDataSource({
      listForSecurity: async () => {
        calls++;
        return [income("2025-12-31", "1000", "600", { standard: "unknown" })];
      },
    });
    const [period] = await source.periods("s1");
    expect(period!.standard).toBe("unknown");
    const metrics = await source.metrics("s1", period!);
    expect(metrics.get("gross_margin")).toEqual({ value: toDecimal("0.4") });
    expect(metrics.get("revenue_growth")).toMatchObject({ value: null, reason: expect.any(String) });
    expect(calls).toBe(1);
  });
});
