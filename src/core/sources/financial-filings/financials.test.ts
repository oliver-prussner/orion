import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computeRatios } from "@/core/finance";
import { parseFinancials } from "./client";
import { financialsToPeriods } from "./financials";
import { asxCodeFromIsin, selectSignalCandidates } from "./select";
import type { Announcement } from "./types";

// Made-up company and figures in the provider's shape.
const body = parseFinancials(JSON.parse(readFileSync(join(__dirname, "fixtures", "financials.json"), "utf8")));

describe("financialsToPeriods", () => {
  it("keeps full years oldest first, skips comparatives and unmapped codes, and stores capex as a payment", () => {
    const { periods, knownAt, lowestAccuracy } = financialsToPeriods(body);
    expect(periods.map((p) => [p.fiscalPeriod, p.periodEnd, p.currency])).toEqual([
      ["FY2024", "2024-06-30", "AUD"],
      ["FY2025", "2025-06-30", "AUD"],
    ]);
    const fy25 = periods[1]!.lines;
    expect(fy25.revenue!.toString()).toBe("240000000");
    expect(fy25.capital_expenditure!.toString()).toBe("10000000");
    expect(Object.keys(fy25).sort()).toEqual(["capital_expenditure", "current_debt", "long_term_debt", "net_income", "operating_cash_flow", "operating_income", "revenue", "shareholders_equity"]);
    // Common equity (without minorities), not total equity; leases are not borrowings.
    expect(fy25.shareholders_equity!.toString()).toBe("200000000");
    expect(fy25.long_term_debt!.toString()).toBe("40000000");
    expect(knownAt).toBe("2025-08-28");
    expect(lowestAccuracy).toBe(0.823);
  });

  it("gives Orion's ratios: 20% operating margin, 20% revenue growth, 12.5% FCF margin, 100% FCF conversion, ROE 30/190, debt to equity 0.25", () => {
    const { periods } = financialsToPeriods(body);
    const latest = computeRatios(periods).filter((r) => r.fiscalPeriodEnd === "2025-06-30");
    const v = (m: string) => latest.find((r) => r.metric === m)?.value?.toString();
    expect(v("operating_margin")).toBe("0.2");
    expect(v("revenue_growth")).toBe("0.2");
    expect(v("fcf_margin")).toBe("0.125");
    expect(v("fcf_conversion")).toBe("1");
    expect(Number(v("return_on_equity"))).toBeCloseTo(30 / 190, 12);
    expect(v("debt_to_equity")).toBe("0.25");
  });

  it("treats a company with no coverage as no figures, not zeros", () => {
    expect(financialsToPeriods({ ...body, periods: [] }).periods).toEqual([]);
  });
});

describe("ASX discovery candidates", () => {
  const ann = (id: string, companyId: number, code: string): Announcement => ({
    providerId: id, providerCompanyId: companyId, companyName: "X", isins: [], title: "Made-up", releasedAt: new Date("2026-12-18T00:00:00Z"), typeCode: code, typeName: code, categoryName: "c", sourceFilingType: null,
    documentUrl: "https://cdn.example.com/a.pdf", viewerUrl: null, realtime: true,
  });

  it("reads the ASX code from an Australian ordinary-share ISIN only", () => {
    expect(asxCodeFromIsin("AU000000NEW5")).toBe("NEW");
    expect(asxCodeFromIsin("AU0000123456")).toBeNull();
    expect(asxCodeFromIsin("US0378331005")).toBeNull();
  });

  it("keeps director, substantial-holder and takeover announcements of untracked companies", () => {
    const out = selectSignalCandidates([ann("1", 1, "DIRS"), ann("2", 2, "MRQ"), ann("3", 3, "TAR"), ann("4", 4, "ER"), ann("5", 9, "DIRS")], new Set([9]));
    expect(out.map((a) => a.providerId)).toEqual(["1", "2", "3"]);
  });
});
