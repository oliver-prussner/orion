import { describe, expect, it } from "vitest";
import { plainDate, toDecimal, type StandardLineCode } from "@/core/finance";
import { prescreenCompany, prescreenFitsIndustry, rankPrescreens } from "./prescreen";
import { prescreenSignal } from "./signals";
import { universeCompanyFigures, type UniverseFigure } from "./universe";

// Made-up filers. Figures in US dollars.
const fig = (cik: string, metric: StandardLineCode, concept: string, period: string, value: string): UniverseFigure => ({
  cik,
  metric,
  concept,
  period,
  periodEnd: plainDate(period.startsWith("CY2024") ? "2024-12-31" : "2025-12-31"),
  value: toDecimal(value),
});

function company(cik: string, revenue: [string, string], op: string, net: string, ocf: string, capex: string, equity: [string, string], debt: string) {
  return universeCompanyFigures(
    cik,
    [
      fig(cik, "revenue", "Revenues", "CY2024", revenue[0]),
      fig(cik, "revenue", "Revenues", "CY2025", revenue[1]),
      fig(cik, "operating_income", "OperatingIncomeLoss", "CY2025", op),
      fig(cik, "net_income", "NetIncomeLoss", "CY2025", net),
      fig(cik, "operating_cash_flow", "NetCashProvidedByUsedInOperatingActivities", "CY2025", ocf),
      fig(cik, "capital_expenditure", "PaymentsToAcquirePropertyPlantAndEquipment", "CY2025", capex),
      fig(cik, "shareholders_equity", "StockholdersEquity", "CY2024Q4I", equity[0]),
      fig(cik, "shareholders_equity", "StockholdersEquity", "CY2025Q4I", equity[1]),
      fig(cik, "long_term_debt", "LongTermDebtNoncurrent", "CY2025Q4I", debt),
    ],
    [2024, 2025],
  );
}

const asOf = plainDate("2026-12-05");

describe("prescreenCompany", () => {
  it("scores a strong company from its measured figures", () => {
    // Revenue 1,000m -> 1,250m (+25%), operating margin 30%, FCF (400 - 50) / 1,250 = 28%, FCF/NI 350/300 = 1.17, ROE 300 / 1,000 avg = 30%, D/E 0.2.
    const r = prescreenCompany(company("1", ["1000000000", "1250000000"], "375000000", "300000000", "400000000", "50000000", ["900000000", "1100000000"], "220000000"), asOf, "test")!;
    expect(r.measured).toBe(6);
    expect(r.factors).toBe(6);
    expect(r.result.grade).toBe("A");
    expect(r.result.total!.toString()).toBe("100");
    expect(r.values.revenue_growth!.toString()).toBe("0.25");
  });

  it("leaves out companies below the revenue floor and ones with too little measured", () => {
    expect(prescreenCompany(company("2", ["50000000", "60000000"], "10000000", "8000000", "9000000", "1000000", ["40000000", "50000000"], "0"), asOf, "test")).toBeNull();
    const thin = universeCompanyFigures("3", [fig("3", "revenue", "Revenues", "CY2025", "500000000")], [2024, 2025]);
    expect(prescreenCompany(thin, asOf, "test")).toBeNull();
  });

  it("leaves out a company whose latest year ends after the pre-screen date (no look-ahead)", () => {
    const strong = company("4", ["1000000000", "1250000000"], "375000000", "300000000", "400000000", "50000000", ["900000000", "1100000000"], "220000000");
    expect(prescreenCompany(strong, plainDate("2025-11-30"), "test")).toBeNull();
    expect(prescreenCompany(strong, plainDate("2025-12-31"), "test")).not.toBeNull();
  });

  it("leaves out a company that makes more than it sells: its stored revenue is only part of the business (D-076)", () => {
    const strong = { rev: ["1000000000", "1250000000"] as [string, string], eq: ["900000000", "1100000000"] as [string, string] };
    // Operating profit, net profit and operating cash in turn just above revenue of 1,250m; equal to it still counts.
    expect(prescreenCompany(company("5", strong.rev, "1250000001", "300000000", "400000000", "50000000", strong.eq, "0"), asOf, "test")).toBeNull();
    expect(prescreenCompany(company("5", strong.rev, "375000000", "1250000001", "400000000", "50000000", strong.eq, "0"), asOf, "test")).toBeNull();
    expect(prescreenCompany(company("5", strong.rev, "375000000", "300000000", "1250000001", "50000000", strong.eq, "0"), asOf, "test")).toBeNull();
    expect(prescreenCompany(company("5", strong.rev, "1250000000", "300000000", "400000000", "50000000", strong.eq, "0"), asOf, "test")).not.toBeNull();
  });

  it("does not judge banks, insurers, blank-cheque companies or property (D-076)", () => {
    for (const sic of ["6022", "6199", "6211", "6331", "6411", "6512", "6770", "6798"]) expect(prescreenFitsIndustry(sic), sic).toBe(false);
    // Copper, medicines, software, business services, and royalty owners, which report ordinary margins.
    for (const sic of ["1000", "2834", "7372", "7389", "6794"]) expect(prescreenFitsIndustry(sic), sic).toBe(true);
  });

  it("ranks highest first, larger company on a tie", () => {
    const strong = prescreenCompany(company("1", ["1000000000", "1250000000"], "375000000", "300000000", "400000000", "50000000", ["900000000", "1100000000"], "220000000"), asOf, "test")!;
    const sameButBigger = prescreenCompany(company("4", ["2000000000", "2500000000"], "750000000", "600000000", "800000000", "100000000", ["1800000000", "2200000000"], "440000000"), asOf, "test")!;
    const weak = prescreenCompany(company("5", ["1000000000", "1000000000"], "20000000", "10000000", "5000000", "20000000", ["900000000", "900000000"], "1800000000"), asOf, "test")!;
    expect(rankPrescreens([weak, strong, sameButBigger]).map((r) => r.cik)).toEqual(["4", "1", "5"]);
  });
});

describe("prescreenSignal", () => {
  it("opens an idea with the figures and says price is not checked", () => {
    const s = prescreenSignal({ total: "82.5", grade: "A", rank: 3, ranked: 1200, measured: 6, factors: 6, period: "CY2025", periodEnd: plainDate("2025-12-31"), valueLines: ["Operating margin 30.0%"], strongest: "Profitability", weakest: "Growth" });
    expect(s.kind).toBe("discovery_prescreen");
    expect(s.direction).toBe("opportunity");
    expect(s.summary).toBe(
      "Ranked 3 of 1200 US companies on Orion's discovery pre-screen: 82.5/100 (confidence A, 6 of 6 factors measured) from CY2025 SEC figures. Operating margin 30.0%. Strongest: Profitability; weakest: Growth. No price or valuation is checked yet.",
    );
    expect(s.card.evidence).toMatchObject({ status: "answered", category: "company_reported" });
  });
});
