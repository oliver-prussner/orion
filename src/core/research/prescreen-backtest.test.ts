import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import { backtestReport, backtestYear, median } from "./prescreen-backtest";
import type { UniverseFigure } from "./universe";

// Made-up filers. Base year 2021 (screened on 2020 and 2021), outcomes in 2023.
function company(cik: string, margin: number, later: { revenue: number; operating: number; ocf: number; capex: number } | null): UniverseFigure[] {
  const f = (metric: string, concept: string, period: string, value: number): UniverseFigure => ({
    cik,
    metric,
    concept,
    period,
    periodEnd: plainDate(`${period.slice(2, 6)}-12-31`),
    value: toDecimal(String(value)),
  });
  const m = 1_000_000;
  const rows = [
    f("revenue", "Revenues", "CY2020", 1000 * m),
    f("revenue", "Revenues", "CY2021", 1200 * m),
    f("operating_income", "OperatingIncomeLoss", "CY2021", 1200 * m * margin),
    f("net_income", "NetIncomeLoss", "CY2021", 150 * m),
    f("operating_cash_flow", "NetCashProvidedByUsedInOperatingActivities", "CY2021", 200 * m),
    f("capital_expenditure", "PaymentsToAcquirePropertyPlantAndEquipment", "CY2021", 40 * m),
  ];
  if (later) {
    rows.push(
      f("revenue", "Revenues", "CY2023", later.revenue * m),
      f("operating_income", "OperatingIncomeLoss", "CY2023", later.operating * m),
      f("operating_cash_flow", "NetCashProvidedByUsedInOperatingActivities", "CY2023", later.ocf * m),
      f("capital_expenditure", "PaymentsToAcquirePropertyPlantAndEquipment", "CY2023", later.capex * m),
    );
  }
  return rows;
}

describe("pre-screen backtest", () => {
  it("takes the median of odd and even lists", () => {
    expect(median([3, 1, 2].map((n) => toDecimal(n)))!.toString()).toBe("2");
    expect(median([4, 1, 2, 3].map((n) => toDecimal(n)))!.toString()).toBe("2.5");
    expect(median([])).toBeNull();
  });

  it("compares the top tenth with the rest two years on", () => {
    const figures = [
      // Best pre-screen: revenue 1200 -> 1452 (10% a year), margin 25%, FCF positive.
      ...company("1", 0.3, { revenue: 1452, operating: 363, ocf: 300, capex: 50 }),
      // Middle: still reporting, revenue flat, margin 5%, FCF negative.
      ...company("2", 0.2, { revenue: 1200, operating: 60, ocf: 40, capex: 80 }),
      // Weakest: stopped reporting.
      ...company("3", 0.12, null),
    ];
    const y = backtestYear(figures, 2021, plainDate("2022-05-01"));
    expect(y.prescreened).toBe(3);
    expect(y.top).toMatchObject({ companies: 1 });
    expect(y.top.stillReporting!.toString()).toBe("1");
    expect(y.top.medianRevenueGrowth!.toDecimalPlaces(10).toString()).toBe("0.1");
    expect(y.top.medianOperatingMargin!.toString()).toBe("0.25");
    expect(y.top.positiveFreeCashFlow!.toString()).toBe("1");
    expect(y.rest.companies).toBe(2);
    expect(y.rest.stillReporting!.toString()).toBe("0.5");
    expect(y.rest.medianRevenueGrowth!.toString()).toBe("0");
    expect(y.rest.positiveFreeCashFlow!.toString()).toBe("0");
    // Nobody is turning up in these figures (no 2019 revenue); all three are over US$50m.
    expect(y.turning.companies).toBe(0);
    expect(y.all.companies).toBe(3);
    expect(y.turningPicked.companies).toBe(0);
    expect(backtestReport([y])).toHaveLength(8);
    expect(backtestReport([y])[0]).toBe("Pre-screen CY2021 (3 companies), outcomes in CY2023:");
    expect(backtestReport([y])[1]).toContain("top tenth: 1 companies; still reporting 100.0%; median revenue growth 10.0% a year");
  });

  it("splits the inflection cohort into what the job flags, strong and sound", () => {
    const m = 1_000_000;
    const f = (metric: string, concept: string, period: string, value: number): UniverseFigure => ({
      cik: "4",
      metric,
      concept,
      period,
      periodEnd: plainDate(`${period.slice(2, 6)}-12-31`),
      value: toDecimal(String(value * m)),
    });
    const figures = [
      ...company("1", 0.3, { revenue: 1452, operating: 363, ocf: 300, capex: 50 }),
      // Turning up: growth 11.1% -> 30%, margin 0% -> 10% (two checks).
      f("revenue", "Revenues", "CY2019", 900),
      f("revenue", "Revenues", "CY2020", 1000),
      f("operating_income", "OperatingIncomeLoss", "CY2020", 0),
      f("revenue", "Revenues", "CY2021", 1300),
      f("operating_income", "OperatingIncomeLoss", "CY2021", 130),
      f("revenue", "Revenues", "CY2023", 1573),
    ];
    const y = backtestYear(figures, 2021, plainDate("2022-05-01"));
    expect(y.turning.companies).toBe(1);
    expect(y.turningPicked.companies).toBe(1);
    expect(y.turningStrong.companies).toBe(0);
    expect(y.turningPicked.medianRevenueGrowth!.toDecimalPlaces(10).toString()).toBe("0.1");
    expect(backtestReport([y])[4]).toContain("of which the 10 the job would flag: 1 companies");
  });
});
