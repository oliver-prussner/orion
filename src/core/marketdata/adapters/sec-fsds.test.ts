import { describe, expect, it } from "vitest";
import { fsdsPeriodLabel, readFsdsFilings, selectFsdsFigures, type FsdsConcept } from "./sec-fsds";

// Made-up filings and figures in SEC's tab-separated layout.
const tsv = (...rows: string[][]) => rows.map((r) => r.join("\t"));

const SUB = tsv(
  ["adsh", "cik", "name", "sic", "form", "period", "fy", "fp", "filed"],
  ["0000000001-26-000001", "0000001", "Example Widgets Inc.", "3500", "10-K", "20251231", "2025", "FY", "20260220"],
  ["0000000001-26-000002", "1", "Example Widgets Inc.", "3500", "10-Q", "20260331", "2026", "Q1", "20260505"],
  ["0000000002-26-000001", "2", "June Year Co", "2000", "10-K/A", "20250630", "2025", "FY", "20260110"],
  ["0000000003-26-000001", "3", "No Date Co", "2000", "10-K", "", "2025", "FY", "20260110"],
);

const CONCEPTS: FsdsConcept[] = [
  { metric: "revenue", tag: "RevenueFromContractWithCustomerExcludingAssessedTax", instant: false, unit: "USD" },
  { metric: "revenue", tag: "Revenues", instant: false, unit: "USD" },
  { metric: "total_assets", tag: "Assets", instant: true, unit: "USD" },
  { metric: "diluted_shares", tag: "WeightedAverageNumberOfDilutedSharesOutstanding", instant: false, unit: "shares" },
];

// 2024+ layout: segments before coreg.
const NUM_HEADER = ["adsh", "tag", "version", "ddate", "qtrs", "uom", "segments", "coreg", "value", "footnote"];
const A = "0000000001-26-000001";
const NUM = tsv(
  NUM_HEADER,
  [A, "Revenues", "us-gaap/2025", "20251231", "4", "USD", "", "", "1200.0000", ""],
  [A, "RevenueFromContractWithCustomerExcludingAssessedTax", "us-gaap/2025", "20251231", "4", "USD", "", "", "1150", ""],
  // Prior year in the same report (a restatement shows here).
  [A, "RevenueFromContractWithCustomerExcludingAssessedTax", "us-gaap/2025", "20241231", "4", "USD", "", "", "990.5000", ""],
  // Dropped: a segment, a co-registrant, a quarter, a custom tag version, an older year, a wrong unit.
  [A, "Revenues", "us-gaap/2025", "20251231", "4", "USD", "ProductOrService=Widgets;", "", "700", ""],
  [A, "Assets", "us-gaap/2025", "20251231", "0", "USD", "", "Subsidiary LLC", "1", ""],
  [A, "Revenues", "us-gaap/2025", "20251231", "1", "USD", "", "", "300", ""],
  [A, "Revenues", A, "20251231", "4", "USD", "", "", "5", ""],
  [A, "Assets", "us-gaap/2025", "20231231", "0", "USD", "", "", "3", ""],
  [A, "Assets", "us-gaap/2025", "20251231", "0", "EUR", "", "", "4", ""],
  [A, "Assets", "us-gaap/2025", "20251231", "0", "USD", "", "", "5000", ""],
  [A, "WeightedAverageNumberOfDilutedSharesOutstanding", "us-gaap/2025", "20251231", "4", "shares", "", "", "100", ""],
  // Quarterly report: not an annual report, so not kept.
  ["0000000001-26-000002", "Assets", "us-gaap/2025", "20260331", "0", "USD", "", "", "5100", ""],
  // June year end: the year to June 2025 is CY2024; its balance is CY2025Q2I.
  ["0000000002-26-000001", "Revenues", "us-gaap/2024", "20250630", "4", "USD", "", "", "80", ""],
  ["0000000002-26-000001", "Assets", "us-gaap/2024", "20250630", "0", "USD", "", "", "40", ""],
  ["0000000002-26-000001", "Assets", "us-gaap/2024", "20250630", "0", "USD", "", "", "not a number", ""],
);

describe("SEC financial statement data sets", () => {
  it("keeps annual reports with their filing dates", async () => {
    const { filings, skipped } = await readFsdsFilings(SUB);
    expect([...filings.keys()]).toEqual(["0000000001-26-000001", "0000000002-26-000001"]);
    expect(filings.get(A)).toEqual({ accession: A, cik: "1", name: "Example Widgets Inc.", form: "10-K", period: "2025-12-31", filedOn: "2026-02-20" });
    expect(skipped).toBe(1);
  });

  it("picks whole-company annual figures for the report's year and the year before", async () => {
    const { filings } = await readFsdsFilings(SUB);
    const { figures, rows, badValues } = await selectFsdsFigures(NUM, filings, CONCEPTS);
    expect(rows).toBe(NUM.length - 1);
    expect(badValues).toBe(1);
    const brief = figures.map((f) => `${f.cik} ${f.metric} ${f.period} ${f.periodEnd} ${f.concept} ${f.value} ${f.filedOn}`).sort();
    expect(brief).toEqual([
      "1 diluted_shares CY2025 2025-12-31 WeightedAverageNumberOfDilutedSharesOutstanding 100 2026-02-20",
      "1 revenue CY2024 2024-12-31 RevenueFromContractWithCustomerExcludingAssessedTax 990.5 2026-02-20",
      // Both revenue tags of the same filing are kept.
      "1 revenue CY2025 2025-12-31 RevenueFromContractWithCustomerExcludingAssessedTax 1150 2026-02-20",
      "1 revenue CY2025 2025-12-31 Revenues 1200 2026-02-20",
      "1 total_assets CY2025Q4I 2025-12-31 Assets 5000 2026-02-20",
      "2 revenue CY2024 2025-06-30 Revenues 80 2026-01-10",
      "2 total_assets CY2025Q2I 2025-06-30 Assets 40 2026-01-10",
    ]);
  });

  it("reads the older layout without a segments column", async () => {
    const { filings } = await readFsdsFilings(SUB);
    const older = tsv(["adsh", "tag", "version", "coreg", "ddate", "qtrs", "uom", "value", "footnote"], [A, "Assets", "us-gaap/2025", "", "20251231", "0", "USD", "5000", ""]);
    const { figures } = await selectFsdsFigures(older, filings, CONCEPTS);
    expect(figures.map((f) => f.value)).toEqual(["5000"]);
  });

  it("refuses files without the columns it needs", async () => {
    await expect(readFsdsFilings(tsv(["adsh", "cik", "form"]))).rejects.toThrow(/sub.txt has no name, period, filed column/);
    await expect(readFsdsFilings([])).rejects.toThrow(/sub.txt is empty/);
  });

  it("labels periods the way SEC's frames do", () => {
    expect(fsdsPeriodLabel("2025-12-31", false)).toBe("CY2025");
    expect(fsdsPeriodLabel("2025-09-30", false)).toBe("CY2025");
    expect(fsdsPeriodLabel("2025-06-30", false)).toBe("CY2024");
    expect(fsdsPeriodLabel("2025-01-31", false)).toBe("CY2024");
    expect(fsdsPeriodLabel("2025-12-31", true)).toBe("CY2025Q4I");
    expect(fsdsPeriodLabel("2025-01-31", true)).toBe("CY2025Q1I");
  });
});
