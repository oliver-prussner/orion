import { describe, expect, it } from "vitest";
import { computeRatios, currency, mergeStatements, plainDate, toDecimal } from "@/core/finance";
import { companyStatements } from "./figures";

/** Made-up statements in whole dollars. */
const statement = (provider: string, end: string, type: "income" | "balance_sheet", lines: Record<string, string>, options: { retrieved?: string; currency?: "USD" | "AUD" } = {}) => ({
  provider,
  retrievedAt: new Date(options.retrieved ?? "2026-12-01T00:00:00Z"),
  type,
  fiscalPeriod: `FY${end.slice(0, 4)}`,
  periodEnd: plainDate(end),
  periodLength: "annual" as const,
  currency: currency(options.currency ?? "USD"),
  unit: toDecimal(1),
  lineItems: Object.entries(lines).map(([code, value]) => ({ code, value: toDecimal(value) })),
});
const linesAt = (statements: Parameters<typeof mergeStatements>[0], end: string) =>
  Object.fromEntries(Object.entries(mergeStatements(statements).find((p) => p.periodEnd === end)!.lines).map(([k, v]) => [k, v!.toString()]));

const sec = [
  statement("sec-edgar", "2024-12-31", "balance_sheet", { cash: "50", shareholders_equity: "250" }),
  statement("sec-edgar", "2025-12-31", "balance_sheet", { cash: "60", shareholders_equity: "300" }),
];

describe("companyStatements (D-083)", () => {
  it("fills a line the chosen provider leaves out, and never replaces one it gives, whatever the order", () => {
    const report = statement("company-report", "2025-12-31", "balance_sheet", { cash: "61", long_term_debt: "40", current_debt: "0" });
    for (const input of [[...sec, report], [report, ...sec]]) {
      expect(linesAt(companyStatements(input), "2025-12-31")).toEqual({ cash: "60", shareholders_equity: "300", long_term_debt: "40", current_debt: "0" });
      expect(linesAt(companyStatements(input), "2024-12-31")).toEqual({ cash: "50", shareholders_equity: "250" });
    }
    // Debt to equity 40 / 300, only for the year the report covers.
    const ratios = computeRatios(mergeStatements(companyStatements([...sec, report]))).filter((r) => r.metric === "debt_to_equity");
    expect(ratios.map((r) => r.value?.toDecimalPlaces(4).toString() ?? null)).toEqual([null, "0.1333"]);
  });

  it("adds no year, no other currency and no line twice", () => {
    const used = companyStatements([
      statement("sec-edgar", "2022-12-31", "balance_sheet", { cash: "45", shareholders_equity: "200" }),
      ...sec,
      statement("company-report", "2023-12-31", "balance_sheet", { long_term_debt: "10" }),
      statement("company-report", "2024-12-31", "balance_sheet", { long_term_debt: "20" }, { currency: "AUD" }),
      statement("company-report", "2025-12-31", "balance_sheet", { long_term_debt: "40" }),
      statement("another", "2025-12-31", "balance_sheet", { long_term_debt: "99" }, { retrieved: "2026-11-01T00:00:00Z" }),
    ]);
    expect(used).toHaveLength(4);
    expect(linesAt(used, "2025-12-31").long_term_debt).toBe("40");
  });

  it("leaves one provider's statements as they are", () => {
    expect(companyStatements(sec)).toEqual(sec);
    expect(companyStatements([])).toEqual([]);
  });
});
