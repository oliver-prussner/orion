import { describe, expect, it } from "vitest";
import { freeCashFlow, mergeStatements } from "@/core/finance";
import type { FinancialStatement } from "@/core/marketdata/types";
import { MAX_STATEMENTS_FILE_BYTES, parseStatementsFile, type StatementsFile } from "./file";
import { exampleStatementsFile } from "./fixtures/example-statements";
import { checkStatementsFile, StatementsImportError } from "./import";
import { statementsSessionPrompt } from "./template";

// A made-up company; the figures are invented and hand-balanced.
const EXAMPLE = JSON.stringify(exampleStatementsFile());
const example = (): StatementsFile => exampleStatementsFile();
const parse = (file: unknown) => parseStatementsFile(JSON.stringify(file));

describe("parseStatementsFile", () => {
  it("turns the example file into six statements in thousands of AUD", () => {
    const result = parseStatementsFile(EXAMPLE);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    expect(result.statements).toHaveLength(6);
    expect(result.warnings).toEqual([]);
    const income = result.statements.find((s) => s.type === "income" && s.fiscalPeriod === "FY2026")!;
    expect(income.periodLength).toBe("annual");
    expect(income.currency).toBe("AUD");
    expect(income.unit.toString()).toBe("1000");
    expect(income.accountingStandard).toBe("ifrs");
    expect(income.lineItems.find((l) => l.code === "revenue")?.value.toString()).toBe("41230");
  });

  it("adds several gains outside operations into one coded line and keeps the printed ones", () => {
    const file = example();
    file.periods[0]!.income.push({ label: "Fair value gain on shares", code: "investment_gains", value: "120" }, { label: "Loss on sale of a business", code: "investment_gains", value: "-20" });
    const result = parse(file);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    const lines = result.statements.find((s) => s.type === "income" && s.fiscalPeriod === file.periods[0]!.fiscalPeriod)!.lineItems;
    expect(lines.filter((l) => l.code === "investment_gains").map((l) => [l.label, l.value.toString()])).toEqual([["Total added up by Orion: Fair value gain on shares + Loss on sale of a business", "100"]]);
    expect(lines.filter((l) => l.label === "Fair value gain on shares")).toMatchObject([{ code: null }]);
  });

  it("adds the profit of a sold business and the gain on its sale, and then the profit adds up (D-212)", () => {
    const file = example();
    file.periods[0]!.income = file.periods[0]!.income.filter((l) => !["pretax_income", "income_tax", "net_income"].includes(l.code ?? ""));
    file.periods[0]!.income.push(
      { label: "Loss before income tax", code: "pretax_income", value: "-28" }, { label: "Income tax expense", code: "income_tax", value: "2" },
      { label: "Gain on sale of subsidiary", code: "discontinued_operations", value: "500" }, { label: "Profit from discontinued operations", code: "discontinued_operations", value: "20" },
      { label: "Profit for the year", code: "net_income", value: "490" },
    );
    const result = parse(file);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    expect(result.statements.find((s) => s.type === "income" && s.fiscalPeriod === file.periods[0]!.fiscalPeriod)!.lineItems.find((l) => l.code === "discontinued_operations")?.value.toString()).toBe("520");
    expect(result.warnings.filter((w) => w.includes("is not net income"))).toEqual([]);
  });

  it("adds several payments for lasting assets into one coded line, counted once in free cash flow", () => {
    const file = example();
    const before = mergeStatements((parse(file) as { statements: FinancialStatement[] }).statements).at(-1)!.lines;
    file.periods[0]!.cashFlow.push({ label: "Payments for software", code: "other_capital_expenditure", value: "120" }, { label: "Payments for capitalised development", code: "other_capital_expenditure", value: "80" });
    const result = parse(file);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    const lines = mergeStatements(result.statements).at(-1)!.lines;
    expect(lines.other_capital_expenditure!.toString()).toBe("200000");
    expect(freeCashFlow(before)!.minus(freeCashFlow(lines)!).toString()).toBe("200000");
    file.periods[0]!.cashFlow.push({ label: "Payments for mine properties", code: "other_capital_expenditure", value: "-900" });
    expect(parse(file).ok).toBe(false);
  });

  it("records figures copied through Morningstar DatAnalysis and asks for a spot check", () => {
    const result = parse({ ...example(), copiedVia: "morningstar_datanalysis" });
    if (!result.ok) throw new Error(result.errors.join("\n"));
    expect(result.file.copiedVia).toBe("morningstar_datanalysis");
    expect(result.warnings).toEqual([expect.stringMatching(/^Figures were copied through Morningstar DatAnalysis/)]);
    const other = parse({ ...example(), copiedVia: "a_website" });
    expect(other.ok).toBe(false);
  });

  it("keeps lines without a code, labels as printed", () => {
    const file = example();
    file.periods[0]!.income.push({ label: "Other income", value: "-12.5" });
    const result = parse(file);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    const income = result.statements.find((s) => s.type === "income" && s.fiscalPeriod === "FY2026")!;
    expect(income.lineItems.at(-1)).toMatchObject({ label: "Other income", code: null });
    expect(income.lineItems.at(-1)!.value.toString()).toBe("-12.5");
  });

  it("refuses values written with commas or brackets", () => {
    const file = example();
    file.periods[0]!.income[0]!.value = "41,230";
    const result = parse(file);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]).toMatch(/^periods\[0\]\.income\[0\]\.value: Write amounts as plain numbers/);
  });

  it("refuses an unbalanced balance sheet and names the period", () => {
    const file = example();
    file.periods[1]!.balanceSheet.find((l) => l.code === "shareholders_equity")!.value = "30000";
    const result = parse(file);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toEqual([expect.stringContaining("FY2025 balance sheet: total assets (90000) differ")]);
  });

  it("refuses periods that are not a year, half or quarter, repeat, or end after publication", () => {
    const file = example();
    file.periods[0]!.periodStart = "2026-03-01";
    file.periods[1]!.periodEnd = "2026-06-30";
    file.periods[1]!.periodStart = "2025-07-01";
    file.source.publishedOn = "2026-06-01";
    const result = parse(file);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([
        expect.stringContaining("FY2026: Reporting period 2026-03-01 to 2026-06-30 is not"),
        "FY2025: another period also ends on 2026-06-30.",
        "FY2025: the period ends after the report was published (2026-06-01).",
      ]);
    }
  });

  it("warns about a missing statement but imports the rest", () => {
    const file = example();
    file.periods[1]!.cashFlow = [];
    const result = parse(file);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    expect(result.statements).toHaveLength(5);
    expect(result.warnings).toEqual(["FY2025: no cash flow lines."]);
  });

  it("refuses files that are not JSON or not this format", () => {
    expect(parseStatementsFile("not json")).toEqual({ ok: false, errors: ["The file is not valid JSON."] });
    const result = parse({ ...example(), format: "orion-research" });
    expect(result.ok).toBe(false);
  });
});

describe("checkStatementsFile", () => {
  it("refuses files over the size limit before parsing", () => {
    expect(() => checkStatementsFile("x".repeat(MAX_STATEMENTS_FILE_BYTES + 1))).toThrow(StatementsImportError);
  });
});

describe("statementsSessionPrompt", () => {
  it("names the company and the date and lists every line code", () => {
    const prompt = statementsSessionPrompt({ exchange: "ASX", code: "ZZX", name: "Example Ltd", asOf: "2026-12-19" });
    expect(prompt).toContain("Example Ltd (ASX:ZZX)");
    expect(prompt).toContain("2026-12-19");
    expect(prompt).toContain("`shareholders_equity` (balanceSheet)");
    expect(prompt).toContain('"format": "orion-statements"');
  });
});
