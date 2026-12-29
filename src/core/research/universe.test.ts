import { describe, expect, it } from "vitest";
import { plainDate, SEC_REVENUE_TAGS, toDecimal } from "@/core/finance";
import { framePeriod, interestRead, latestCompleteYear, UNIVERSE_CONCEPTS, universeCompanyFigures, universeFrameRequests, universeStoredPeriods, universeSyncRequests, type UniverseFigure } from "./universe";

// Made-up companies; figures hand-checked below.
const fig = (metric: string, concept: string, period: string, periodEnd: string, value: string): UniverseFigure => ({ cik: "1", metric, concept, period, periodEnd: plainDate(periodEnd), value: toDecimal(value) });

const decemberCompany: UniverseFigure[] = [
  fig("revenue", "Revenues", "CY2024", "2024-12-31", "100"),
  fig("operating_income", "OperatingIncomeLoss", "CY2024", "2024-12-31", "10"),
  fig("net_income", "NetIncomeLoss", "CY2024", "2024-12-31", "8"),
  fig("shareholders_equity", "StockholdersEquity", "CY2024Q4I", "2024-12-31", "50"),
  fig("revenue", "Revenues", "CY2025", "2025-12-31", "120"),
  // Filed for one year only: the tag held for both years is used, so growth compares like with like.
  fig("revenue", "RevenueFromContractWithCustomerExcludingAssessedTax", "CY2025", "2025-12-31", "90"),
  fig("operating_income", "OperatingIncomeLoss", "CY2025", "2025-12-31", "18"),
  fig("net_income", "NetIncomeLoss", "CY2025", "2025-12-31", "12"),
  fig("operating_cash_flow", "NetCashProvidedByUsedInOperatingActivities", "CY2025", "2025-12-31", "20"),
  fig("capital_expenditure", "PaymentsToAcquirePropertyPlantAndEquipment", "CY2025", "2025-12-31", "5"),
  fig("long_term_debt", "LongTermDebtNoncurrent", "CY2025Q4I", "2025-12-31", "14"),
  fig("shareholders_equity", "StockholdersEquity", "CY2025Q4I", "2025-12-31", "70"),
];

const ratio = (r: ReturnType<typeof universeCompanyFigures>, metric: string) => r.ratios.find((x) => x.metric === metric && x.fiscalPeriod === "CY2025");

describe("universe figures", () => {
  it("lists every frame for the years, yearly totals as CY and balances as year-end instants", () => {
    const requests = universeFrameRequests([2025]);
    expect(requests).toHaveLength(UNIVERSE_CONCEPTS.reduce((n, c) => n + c.concepts.length, 0));
    expect(requests).toContainEqual({ concept: "Revenues", metric: "revenue", unit: "USD", period: "CY2025", year: 2025 });
    expect(requests).toContainEqual({ concept: "StockholdersEquity", metric: "shareholders_equity", unit: "USD", period: "CY2025Q4I", year: 2025 });
    expect(requests).toContainEqual({ concept: "WeightedAverageNumberOfDilutedSharesOutstanding", metric: "diluted_shares", unit: "shares", period: "CY2025", year: 2025 });
    expect(framePeriod(UNIVERSE_CONCEPTS[0]!, 2024)).toBe("CY2024");
  });

  it("syncs two years of every concept plus revenue a year earlier, for the inflection screen", () => {
    const sync = universeSyncRequests(2025);
    expect(sync.filter((r) => r.year === 2023).map((r) => r.concept)).toEqual([...SEC_REVENUE_TAGS]);
    expect(sync.filter((r) => r.year === 2024)).toHaveLength(universeFrameRequests([2024]).length);
    expect(universeStoredPeriods(2025)).toContain("CY2023");
  });

  it("counts a company with no debt figure and no interest to speak of as debt-free, once interest was read (D-147)", () => {
    const silent = [...decemberCompany.filter((f) => f.metric !== "long_term_debt"), fig("total_assets", "Assets", "CY2025Q4I", "2025-12-31", "1000")];
    const debt = (figures: UniverseFigure[], interestKnown = true) => ratio(universeCompanyFigures("1", figures, [2024, 2025], { interestKnown }), "debt_to_equity")?.value?.toString();
    expect(debt(silent)).toBe("0");
    expect(debt(silent, false)).toBeUndefined();
    // 0.1% of 1,000 is 1: that much is a facility fee, more is a sign of debt, under any tag.
    expect(debt([...silent, fig("interest_expense", "InterestExpense", "CY2025", "2025-12-31", "1")])).toBe("0");
    expect(debt([...silent, fig("interest_expense", "InterestExpense", "CY2025", "2025-12-31", "0"), fig("interest_expense", "InterestPaidNet", "CY2025", "2025-12-31", "1.1")])).toBeUndefined();
    // A debt figure is kept: 14 / 70.
    expect(debt([...decemberCompany, fig("total_assets", "Assets", "CY2025Q4I", "2025-12-31", "1000")])).toBe("0.2");
    // Silence means nothing until every interest tag was read for the year.
    const tags = universeSyncRequests(2025).filter((r) => r.metric === "interest_expense");
    expect(tags.map((r) => r.period)).toEqual(tags.map(() => "CY2025"));
    const all = tags.map((r) => fig("interest_expense", r.concept, "CY2025", "2025-12-31", "5"));
    expect(interestRead(all, 2025)).toBe(true);
    expect(interestRead(all.slice(1), 2025)).toBe(false);
    expect(interestRead(all, 2024)).toBe(false);
  });

  it("counts finance leases as debt, once (D-153)", () => {
    const debt = (figures: UniverseFigure[]) => ratio(universeCompanyFigures("1", figures, [2024, 2025]), "debt_to_equity")?.value?.toString();
    const leases = [fig("finance_leases", "FinanceLeaseLiability", "CY2025Q4I", "2025-12-31", "21"), fig("finance_leases", "FinanceLeaseLiabilityNoncurrent", "CY2025Q4I", "2025-12-31", "20")];
    // (14 + 21) / 70, not 14 + 21 + 20.
    expect(debt([...decemberCompany, ...leases])).toBe("0.5");
    // This debt tag holds the leases already: 14 / 70.
    const together = decemberCompany.map((f) => (f.metric === "long_term_debt" ? { ...f, concept: "LongTermDebtAndCapitalLeaseObligations" } : f));
    expect(debt([...together, ...leases])).toBe("0.2");
  });

  it("takes the last calendar year once filers have had time to report", () => {
    expect(latestCompleteYear(plainDate("2026-12-19"))).toBe(2025);
    expect(latestCompleteYear(plainDate("2026-04-14"))).toBe(2024);
    expect(latestCompleteYear(plainDate("2026-04-15"))).toBe(2025);
  });

  it("runs Orion's ratio library over two years", () => {
    const r = universeCompanyFigures("1", decemberCompany, [2025, 2024]);
    expect(r.periods.map((p) => p.fiscalPeriod)).toEqual(["CY2024", "CY2025"]);
    // 120 / 100 - 1
    expect(ratio(r, "revenue_growth")?.value?.toString()).toBe("0.2");
    // 18 / 120
    expect(ratio(r, "operating_margin")?.value?.toString()).toBe("0.15");
    // (20 - 5) / 120
    expect(ratio(r, "fcf_margin")?.value?.toString()).toBe("0.125");
    // 12 / ((50 + 70) / 2)
    expect(ratio(r, "return_on_equity")?.value?.toString()).toBe("0.2");
    // 14 / 70
    expect(ratio(r, "debt_to_equity")?.value?.toString()).toBe("0.2");
    expect(r.skippedBalances).toEqual([]);
  });

  it("uses the revenue tag that is the company's total", () => {
    const [total, contract] = SEC_REVENUE_TAGS;
    const revenue = (...figures: UniverseFigure[]) => universeCompanyFigures("1", figures, [2024, 2025]).periods.map((p) => p.lines.revenue?.toString());
    const both = (a: string, b: string) => [
      fig("revenue", total, "CY2024", "2024-12-31", "200"),
      fig("revenue", contract, "CY2024", "2024-12-31", a),
      fig("revenue", total, "CY2025", "2025-12-31", "210"),
      fig("revenue", contract, "CY2025", "2025-12-31", b),
    ];
    // Rent is left out of contract revenue.
    expect(revenue(...both("80", "90"))).toEqual(["200", "210"]);
    // Revenues is one part of the business.
    expect(revenue(...both("900", "1000"))).toEqual(["900", "1000"]);
    // No tag covers both years: each year takes what it has.
    expect(revenue(fig("revenue", contract, "CY2024", "2024-12-31", "100"), fig("revenue", total, "CY2025", "2025-12-31", "120"))).toEqual(["100", "120"]);
  });

  it("leaves out a balance dated far from the year it would pair with", () => {
    const juneCompany = [
      fig("revenue", "Revenues", "CY2025", "2025-06-30", "80"),
      fig("net_income", "NetIncomeLoss", "CY2025", "2025-06-30", "4"),
      fig("shareholders_equity", "StockholdersEquity", "CY2025Q4I", "2025-12-31", "40"),
    ];
    const r = universeCompanyFigures("2", juneCompany, [2025]);
    expect(r.periods[0]!.lines.shareholders_equity).toBeUndefined();
    expect(r.skippedBalances).toEqual(["shareholders_equity at 2025-12-31 (year to 2025-06-30)"]);
    expect(ratio(r, "net_margin")?.value?.toString()).toBe("0.05");
  });

  it("gives no periods for a company with only balances", () => {
    const r = universeCompanyFigures("3", [fig("total_assets", "Assets", "CY2025Q4I", "2025-12-31", "10")], [2025]);
    expect(r.periods).toEqual([]);
    expect(r.ratios).toEqual([]);
  });
});

describe("listings", () => {
  it("maps SEC exchanges and tickers to Orion's", async () => {
    const { orionExchange, orionTicker } = await import("./universe");
    expect(orionExchange("Nasdaq")).toBe("NASDAQ");
    expect(orionExchange("NYSE")).toBe("NYSE");
    expect(orionExchange("OTC")).toBeNull();
    expect(orionExchange(null)).toBeNull();
    expect(orionTicker("brk-b")).toBe("BRK.B");
  });
});

it("keeps one ordinary share a company, and no ticker for one with only preferred shares", async () => {
  const { mainListings } = await import("./universe");
  const row = (cik: string, ticker: string, exchange: string | null) => ({ cik, name: `Example ${cik}`, ticker, exchange });
  const kept = mainListings([
    row("1", "EXWX-PB", "NYSE"), row("1", "EXWX", "NYSE"),
    row("2", "ABCDF", "OTC"), row("2", "ABC", "Nasdaq"),
    row("3", "UTL-PA", "NYSE"), row("3", "UTL-PC", "NYSE"),
    row("4", "GOOGL", "Nasdaq"), row("4", "GOOG", "Nasdaq"),
    row("5", "BRK-B", "NYSE"), row("5", "BRK-A", "NYSE"),
    row("6", "ZZZZO", "Nasdaq"),
    row("7", "OTCQ", "OTC"),
  ]);
  expect(kept.map((l) => [l.cik, l.ticker, l.exchange])).toEqual([["1", "EXWX", "NYSE"], ["2", "ABC", "Nasdaq"], ["3", null, null], ["4", "GOOGL", "Nasdaq"], ["5", "BRK-B", "NYSE"], ["6", null, null], ["7", "OTCQ", "OTC"]]);
  expect(kept[2]!.name).toBe("Example 3");
});
