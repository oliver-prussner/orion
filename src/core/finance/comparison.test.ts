import { describe, expect, it } from "vitest";
import {
  alignPeriods,
  assessComparison,
  compareMetric,
  ComparisonError,
  monthsApart,
  type MetricDefinition,
  type MetricValue,
  type ComparablePeriod,
} from "./comparison";
import { plainDate } from "./dates";
import { toDecimal } from "./decimal";

const fy = (end: string, standard: ComparablePeriod["standard"] = "AASB", currency = "AUD", months = 12): ComparablePeriod => ({
  periodEnd: plainDate(end),
  months,
  label: `FY${end.slice(0, 4)}`,
  standard,
  currency,
});

describe("monthsApart", () => {
  it("rounds day gaps to whole months", () => {
    expect(monthsApart(plainDate("2025-06-30"), plainDate("2025-12-31"))).toBe(6); // 184 days
    expect(monthsApart(plainDate("2025-06-30"), plainDate("2025-09-30"))).toBe(3); // 92 days
    expect(monthsApart(plainDate("2025-06-30"), plainDate("2025-06-30"))).toBe(0);
  });
});

describe("alignPeriods", () => {
  it("pairs a June-year Australian company with a December-year US company and flags the gap", () => {
    // Reference: June year ends. Peer: December year ends. 2024-12-31 is 181 days before
    // 2025-06-30 and 2025-12-31 is 184 days after, so the earlier one is closer.
    const rows = alignPeriods([
      { companyId: "AU", periods: [fy("2024-06-30"), fy("2025-06-30")] },
      { companyId: "US", periods: [fy("2023-12-31", "US GAAP", "USD"), fy("2024-12-31", "US GAAP", "USD"), fy("2025-12-31", "US GAAP", "USD")] },
    ]);
    expect(rows.map((r) => r.anchorEnd)).toEqual(["2025-06-30", "2024-06-30"]);
    expect(rows[0]!.periods.get("US")!.periodEnd).toBe("2024-12-31");
    expect(rows[1]!.periods.get("US")!.periodEnd).toBe("2023-12-31");
    expect(rows[0]!.flags).toEqual([
      { kind: "fiscal-year-end-gap", companyId: "US", months: 6 },
      { kind: "different-standards", standards: ["AASB", "US GAAP"] },
      { kind: "different-currencies", currencies: ["AUD", "USD"] },
    ]);
  });

  it("treats AASB and IFRS as one family and raises no flags for matching years", () => {
    const rows = alignPeriods([
      { companyId: "A", periods: [fy("2025-06-30", "AASB")] },
      { companyId: "B", periods: [fy("2025-06-30", "IFRS")] },
    ]);
    expect(rows[0]!.flags).toEqual([]);
  });

  it("flags an unknown accounting standard even when the other is known", () => {
    const rows = alignPeriods([
      { companyId: "A", periods: [fy("2025-06-30", "AASB")] },
      { companyId: "B", periods: [fy("2025-06-30", "unknown")] },
    ]);
    expect(rows[0]!.flags).toEqual([{ kind: "different-standards", standards: ["AASB", "unknown"] }]);
  });

  it("flags a company with no annual period in the window and ignores half years", () => {
    const rows = alignPeriods([
      { companyId: "A", periods: [fy("2025-06-30")] },
      { companyId: "B", periods: [fy("2025-12-31", "AASB", "AUD", 6), fy("2022-06-30")] },
    ]);
    expect(rows[0]!.periods.get("B")).toBeNull();
    expect(rows[0]!.flags).toEqual([{ kind: "missing-period", companyId: "B" }]);
  });

  it("uses each peer period at most once", () => {
    const rows = alignPeriods([
      { companyId: "A", periods: [fy("2024-06-30"), fy("2025-06-30")] },
      { companyId: "B", periods: [fy("2025-03-31")] },
    ]);
    expect(rows[0]!.periods.get("B")!.periodEnd).toBe("2025-03-31");
    expect(rows[1]!.periods.get("B")).toBeNull();
  });

  it("limits rows and rejects bad input", () => {
    const many = { companyId: "A", periods: ["2021", "2022", "2023", "2024", "2025"].map((y) => fy(`${y}-06-30`)) };
    expect(alignPeriods([many, { companyId: "B", periods: [] }], 2)).toHaveLength(2);
    expect(() => alignPeriods([many])).toThrow(ComparisonError);
    expect(() => alignPeriods([many, many])).toThrow(/twice/);
    expect(() => alignPeriods([many, { companyId: "B", periods: [fy("2025-06-30", "AASB", "AUD", 0)] }])).toThrow(/length/);
  });
});

const metric = (key: string, dimension: MetricDefinition["dimension"], higherIsBetter = true, material = "0.01"): MetricDefinition => ({
  key,
  label: key,
  dimension,
  higherIsBetter,
  materialDifference: toDecimal(material),
});
const val = (v: string): MetricValue => ({ value: toDecimal(v) });
const none: MetricValue = { value: null, reason: "Not reported" };

describe("compareMetric", () => {
  it("picks the best value in the right direction", () => {
    const m = metric("margin", "profitability");
    expect(compareMetric(m, new Map([["A", val("0.20")], ["B", val("0.15")]])).leaders).toEqual(["A"]);
    const debt = metric("debt-to-equity", "balance-sheet", false, "0.05");
    expect(compareMetric(debt, new Map([["A", val("1.2")], ["B", val("0.4")]])).leaders).toEqual(["B"]);
  });

  it("shares the lead within the material difference and calls an all-round tie", () => {
    const m = metric("margin", "profitability");
    // Best 0.200; 0.195 is within 0.01, 0.150 is not.
    expect(compareMetric(m, new Map([["A", val("0.150")], ["B", val("0.195")], ["C", val("0.200")]])).leaders).toEqual(["B", "C"]);
    expect(compareMetric(m, new Map([["A", val("0.200")], ["B", val("0.195")]])).leaders).toEqual([]);
  });

  it("is not comparable when any company lacks data", () => {
    const r = compareMetric(metric("roic", "returns-on-capital"), new Map([["A", val("0.3")], ["B", none]]));
    expect(r.comparable).toBe(false);
    expect(r.leaders).toEqual([]);
    expect(r.missing.get("B")).toBe("Not reported");
  });
});

describe("assessComparison", () => {
  const metrics = [
    metric("gross-margin", "profitability"),
    metric("net-margin", "profitability"),
    metric("revenue-growth", "growth"),
    metric("roic", "returns-on-capital"),
    metric("debt-to-equity", "balance-sheet", false, "0.05"),
    metric("fcf-margin", "cash-flow"),
  ];
  const data = (a: Record<string, MetricValue>, b: Record<string, MetricValue>) =>
    new Map([
      ["A", new Map(Object.entries(a))],
      ["B", new Map(Object.entries(b))],
    ]);

  it("names the company leading a majority of covered dimensions", () => {
    // A leads profitability (2 metrics), returns on capital and cash flow; B leads growth and balance sheet.
    // 5 dimensions covered, A leads 3 > 2.5.
    const r = assessComparison(
      ["A", "B"],
      metrics,
      data(
        { "gross-margin": val("0.6"), "net-margin": val("0.2"), "revenue-growth": val("0.05"), roic: val("0.25"), "debt-to-equity": val("0.8"), "fcf-margin": val("0.18") },
        { "gross-margin": val("0.4"), "net-margin": val("0.1"), "revenue-growth": val("0.15"), roic: val("0.12"), "debt-to-equity": val("0.3"), "fcf-margin": val("0.08") },
      ),
    );
    expect(r.conclusion).toEqual({ kind: "strongest", companyId: "A", dimensionsLed: 3, dimensionsCovered: 5 });
    expect(r.dimensions.find((d) => d.dimension === "profitability")!.leads.get("A")).toBe(2);
    expect(r.dimensions.find((d) => d.dimension === "growth")!.leader).toBe("B");
  });

  it("declines to name a leader when dimensions split evenly", () => {
    // Four dimensions with data: A leads profitability and returns, B leads growth and balance sheet.
    const r = assessComparison(
      ["A", "B"],
      metrics,
      data(
        { "gross-margin": val("0.6"), "net-margin": val("0.2"), "revenue-growth": val("0.05"), roic: val("0.25"), "debt-to-equity": val("0.8"), "fcf-margin": none },
        { "gross-margin": val("0.4"), "net-margin": val("0.1"), "revenue-growth": val("0.15"), roic: val("0.12"), "debt-to-equity": val("0.3"), "fcf-margin": val("0.1") },
      ),
    );
    expect(r.conclusion).toEqual({ kind: "no-clear-leader", dimensionsCovered: 4 });
  });

  it("refuses to rank on thin evidence, however lopsided", () => {
    // A wins both comparable metrics, but only two dimensions and two metrics have data for both.
    const r = assessComparison(
      ["A", "B"],
      metrics,
      data({ "gross-margin": val("0.9"), roic: val("0.5") }, { "gross-margin": val("0.1"), roic: val("0.05"), "revenue-growth": val("0.1") }),
    );
    expect(r.conclusion).toEqual({
      kind: "insufficient-evidence",
      reasons: [
        "Only 2 of the required 3 dimensions have comparable data for every company.",
        "Only 2 of the required 5 metrics have comparable data for every company.",
      ],
    });
  });

  it("rejects duplicate metrics, a single company and rules that allow single-metric ranking", () => {
    expect(() => assessComparison(["A", "B"], [metrics[0]!, metrics[0]!], new Map())).toThrow(/twice/);
    expect(() => assessComparison(["A"], metrics, new Map())).toThrow(ComparisonError);
    expect(() => assessComparison(["A", "B"], metrics, new Map(), { minDimensions: 1, minMetrics: 1 })).toThrow(/at least two/);
  });
});
