import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import { cheapList, cheapListRequests, mayBeCheap, newestQuarter, type PricedCompany } from "./cheap-list";
import type { UniverseFigure } from "./universe";

// Made-up companies.
const TODAY = plainDate("2026-12-30");
const M = 1_000_000;
const company = (over: Partial<PricedCompany> = {}): PricedCompany => ({ cik: "1", name: "Example Widgets Inc", ticker: "EXW-A", exchange: "Nasdaq", close: toDecimal("8"), closeOn: plainDate("2026-12-14"), ...over });
const TAGS: Record<string, string> = {
  revenue: "Revenues",
  operating_income: "OperatingIncomeLoss",
  net_income: "NetIncomeLoss",
  operating_cash_flow: "NetCashProvidedByUsedInOperatingActivities",
  capital_expenditure: "PaymentsToAcquirePropertyPlantAndEquipment",
  share_pay: "ShareBasedCompensation",
  cash: "CashAndCashEquivalentsAtCarryingValue",
  long_term_debt: "LongTermDebtNoncurrent",
  diluted_shares: "WeightedAverageNumberOfDilutedSharesOutstanding",
  shareholders_equity: "StockholdersEquity",
  total_assets: "Assets",
  total_liabilities: "Liabilities",
  short_investments: "ShortTermInvestments",
  debt_due: "DebtCurrent",
  cash_with_restricted: "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
};
const BALANCES = new Set(["cash", "long_term_debt", "shareholders_equity", "total_assets", "total_liabilities", "short_investments", "debt_due", "cash_with_restricted"]);
/** Figures in millions, by "metric period". */
const figures = (values: Record<string, number>, cik = "1"): UniverseFigure[] =>
  Object.entries(values).map(([key, v]) => {
    const [metric, when] = key.split(" ") as [string, string];
    return { cik, metric, concept: TAGS[metric]!, period: BALANCES.has(metric) ? `CY${when}Q4I` : `CY${when}`, periodEnd: plainDate(`${when.slice(0, 4)}-12-31`), value: toDecimal(v).times(M) };
  });
const BASE = {
  "revenue 2024": 200, "revenue 2025": 220, "operating_income 2025": 20, "net_income 2025": 14,
  "operating_cash_flow 2023": 9, "operating_cash_flow 2024": 12, "operating_cash_flow 2025": 22,
  "capital_expenditure 2023": 2, "capital_expenditure 2024": 2, "capital_expenditure 2025": 4,
  "share_pay 2023": 1, "share_pay 2024": 2, "share_pay 2025": 2,
  "cash 2025": 10, "short_investments 2025": 30, "long_term_debt 2025": 15, "debt_due 2025": 5,
  "diluted_shares 2024": 20, "diluted_shares 2025": 19, "shareholders_equity 2025": 100, "total_assets 2025": 180, "total_liabilities 2025": 80,
  "revenue 2025Q3": 50, "revenue 2026Q3": 45,
};
const list = (over: Record<string, number | undefined> = {}, c = company(), most = "10") =>
  cheapList([c], figures(Object.fromEntries(Object.entries({ ...BASE, ...over }).filter((e): e is [string, number] => e[1] !== undefined))), TODAY, toDecimal(most));

describe("cheap US companies with more cash than loans (D-157)", () => {
  it("sets price against profit and spare cash after share pay (hand-worked)", () => {
    // 19m shares at $8 = $152m. Profit $14m is under $20m less 21% tax ($15.8m): 152 / 14 = 10.857.
    // Spare cash 22 - 4 - 2 = 16: 152 / 16 = 9.5. Three years: (6 + 8 + 16) / 3 = 10: 15.2.
    const c = list().companies[0]!;
    expect([c.marketValue, c.timesProfit!.toDecimalPlaces(3), c.timesCash, c.timesCashThreeYears, c.cash, c.loans].map(String)).toEqual(["152000000", "10.857", "9.5", "15.2", "40000000", "20000000"]);
    expect([c.salesGrowth, c.quarterSalesGrowth, c.sharesChange].map(String)).toEqual(["0.1", "-0.1", "-0.05"]);
    expect(c).toMatchObject({ security: "NASDAQ:EXW.A", financialOrProperty: false, maybeForeign: false, yearEnd: "2025-12-31" });
  });

  it("counts operating profit after tax when a one-off lifted net income, and share pay as a cost", () => {
    // Net income 40 with operating profit 20: 152 / 15.8 = 9.62.
    expect(list({ "net_income 2025": 40 }).companies[0]!.timesProfit!.toFixed(2)).toBe("9.62");
    // Share pay 7 leaves 11: 13.8 times, and profit is at 10.9 times, so neither is cheap enough until the cut-off is 14.
    expect(list({ "share_pay 2025": 7 }).companies).toEqual([]);
    expect(list({ "share_pay 2025": 7 }, company(), "14").companies).toHaveLength(1);
    expect(list({ "share_pay 2025": undefined }).companies[0]!.sharePay).toBeNull();
  });

  it("leaves out losses, more loans than cash, no cash figure, tiny companies and share counts that cannot be right", () => {
    expect(list({ "net_income 2025": -1 }).companies).toEqual([]);
    expect(list({ "long_term_debt 2025": 40 }).companies).toEqual([]);
    expect(list({ "cash 2025": undefined })).toMatchObject({ companies: [], noBalance: 1 });
    expect(list({}, company({ close: toDecimal("1.5") })).companies).toEqual([]);
    // 4m shares: $32m against $30m of profit, as when the count is wrong.
    expect(list({ "diluted_shares 2025": 4, "net_income 2025": 30, "operating_income 2025": 40 })).toMatchObject({ companies: [], doubtfulShareCount: 1 });
    expect(list({ "shareholders_equity 2025": 2000 })).toMatchObject({ companies: [], doubtfulShareCount: 1 });
  });

  it("reads every figure only of companies that could make the list", () => {
    // $152m against the larger of $14m profit and $22m cash from operations: 6.9 times.
    const likely = (over: Record<string, number>, most: string) => mayBeCheap([company()], figures({ ...BASE, ...over }), TODAY, toDecimal(most));
    expect(likely({}, "7")).toMatchObject({ checked: 1, companies: [{ cik: "1" }] });
    expect(likely({}, "6.9")).toMatchObject({ checked: 1, companies: [] });
    expect(likely({ "net_income 2025": -1 }, "10")).toMatchObject({ checked: 1, companies: [] });
    expect(mayBeCheap([company({ cik: "9" })], figures(BASE), TODAY, toDecimal("10"))).toEqual({ checked: 0, companies: [] });
  });

  it("uses cash with restricted cash only when nothing else is stated, and says so", () => {
    expect(list({ "cash_with_restricted 2025": 99 }).companies[0]).toMatchObject({ cashWithRestricted: false });
    const c = list({ "cash 2025": undefined, "cash_with_restricted 2025": 12 }).companies[0]!;
    expect([String(c.cash), c.cashWithRestricted]).toEqual(["42000000", true]);
  });

  it("takes cash, loans and the share count from the newest quarter (D-159, hand-worked)", () => {
    const quarter = (metric: string, concept: string, value: number, period = "CY2026Q3I"): UniverseFigure => ({ cik: "1", metric, concept, period, periodEnd: plainDate("2026-09-30"), value: toDecimal(value).times(M) });
    const withQuarter = (...more: UniverseFigure[]) => cheapList([company()], [...figures(BASE), ...more], TODAY, toDecimal("20"));
    const cash = quarter("cash", "CashAndCashEquivalentsAtCarryingValue", 30);
    // Cash 30, a credit line of 12 in place of the old loan of 15, and the 5 due within a year still owed: 17.
    const c = withQuarter(cash, quarter("long_term_debt", "LongTermLineOfCredit", 12)).companies[0]!;
    expect([c.cash, c.loans, c.balanceOn].map(String)).toEqual(["30000000", "17000000", "2026-09-30"]);
    // Cash spent since the year end: 19 does not cover 20.
    expect(withQuarter({ ...cash, value: toDecimal(19 * M) }).companies).toEqual([]);
    // Two shares for one: 38m at $8 = $304m, and 304 / 14 = 21.7, 304 / 16 = 19.
    const split = withQuarter(quarter("diluted_shares", TAGS.diluted_shares!, 38, "CY2026Q3")).companies[0]!;
    expect([split.marketValue, split.timesCash, split.sharesChange].map(String)).toEqual(["304000000", "19", "-0.05"]);
    // A count filed in thousands is not a split.
    expect(String(withQuarter({ ...quarter("diluted_shares", TAGS.diluted_shares!, 1, "CY2026Q3"), value: toDecimal(19000) }).companies[0]!.marketValue)).toBe("152000000");
  });

  it("counts only the part of the business the listed shares own (hand-worked)", () => {
    const also = (metric: string, concept: string, period: string, value: number): UniverseFigure => ({ cik: "1", metric, concept, period, periodEnd: plainDate("2025-12-31"), value: toDecimal(value).times(M) });
    // Profit 14 of 28 is theirs: half. Spare cash 16 / 2 = 8: 152 / 8 = 19. Operating profit 15.8 / 2 = 7.9: 19.24 times.
    const half = cheapList([company()], [...figures(BASE), also("net_income", "ProfitLoss", "CY2025", 28)], TODAY, toDecimal("20")).companies[0]!;
    expect([half.ownersShare, half.timesCash, half.timesProfit!.toFixed(2)].map(String)).toEqual(["0.5", "19", "19.24"]);
    // The same from equity when both profits are filed as one.
    const equity = also("shareholders_equity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", "CY2025Q4I", 125);
    expect(String(cheapList([company()], [...figures(BASE), equity], TODAY, toDecimal("20")).companies[0]!.ownersShare)).toBe("0.8");
    expect(list().companies[0]!.ownersShare).toBeNull();
  });

  it("does not count loans due within a year twice when the debt tag holds them already", () => {
    const own = figures(BASE).map((f) => (f.metric === "long_term_debt" ? { ...f, concept: "LongTermDebt" } : f));
    expect(String(cheapList([company()], own, TODAY, toDecimal("10")).companies[0]!.loans)).toBe("15000000");
  });

  it("puts steady cheapness before one good year, and marks banks and foreign names", () => {
    const steady = figures({ ...BASE, "operating_cash_flow 2023": 22, "operating_cash_flow 2024": 22 }, "2");
    const result = cheapList([company(), company({ cik: "2", ticker: "STD", exchange: "NYSE", name: "Steady Bancorp Ltd." })], [...figures(BASE), ...steady], TODAY, toDecimal("10"));
    expect(result.companies.map((c) => c.security)).toEqual(["NYSE:STD", "NASDAQ:EXW.A"]);
    expect(result.companies[0]).toMatchObject({ financialOrProperty: true, maybeForeign: true });
    expect(list({ "total_liabilities 2025": 170 }).companies[0]!.financialOrProperty).toBe(true);
  });

  it("asks SEC for three years of share pay and the newest quarter most companies have reported", () => {
    expect(["2026-12-30", "2027-03-01", "2027-05-20", "2027-08-20"].map((d) => newestQuarter(plainDate(d)))).toEqual([{ year: 2026, quarter: 3 }, { year: 2026, quarter: 3 }, { year: 2027, quarter: 1 }, { year: 2027, quarter: 2 }]);
    const asked = cheapListRequests(TODAY).map((r) => `${r.concept} ${r.period}`);
    expect(asked).toEqual(expect.arrayContaining(["ShareBasedCompensation CY2023", "ShareBasedCompensation CY2025", "Revenues CY2025Q3", "Revenues CY2026Q3", "DebtCurrent CY2025Q4I"]));
    expect(new Set(asked).size).toBe(asked.length);
  });
});
