import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import { priceCheckLine, researchOrder, type PriceCheck } from "./price-check";

// Made-up companies.
const priced = (pe: string | null, cashYield: string | null): PriceCheck => ({
  fiscalPeriod: "FY2025",
  marketValue: toDecimal("1000"),
  currency: "USD",
  pe: pe === null ? null : toDecimal(pe),
  lossMaking: pe === null,
  cashYield: cashYield === null ? null : toDecimal(cashYield),
  priceDate: plainDate("2026-12-29"),
});
const found = (securityId: string, stage = "spotted", foundByOrion = true) => ({ securityId, stage, foundByOrion });

describe("researchOrder", () => {
  it("starts with those asked for, then the found companies that earned most for their price, then the rest (D-077)", () => {
    const companies = [found("asked", "triaged"), found("dear"), found("cheap"), found("thinCash"), found("loss"), found("unknown"), found("noCash"), found("note", "spotted", false), found("note2", "spotted", false)];
    const checks = new Map<string, PriceCheck>([
      ["asked", priced("80", "0.01")],
      // 1/50 = 2.0% and cash 3%: counts 2.0%.
      ["dear", priced("50", "0.03")],
      // 1/10 = 10% and cash 8%: counts 8%.
      ["cheap", priced("10", "0.08")],
      // 1/8 = 12.5% but cash only 4%: counts 4%.
      ["thinCash", priced("8", "0.04")],
      // A loss counts 0 however much cash came in.
      ["loss", priced(null, "0.2")],
      ["unknown", { missing: "Its price arrives overnight." }],
      ["noCash", priced("5", null)],
      ["note2", priced("5", "0.2")],
    ]);
    expect(researchOrder(companies, checks).map((c) => c.securityId)).toEqual(["asked", "cheap", "thinCash", "dear", "loss", "unknown", "noCash", "note", "note2"]);
  });

  it("puts found companies whose newest quarter turned down after the other found ones, never those ollie asked for (D-110)", () => {
    const companies = [found("asked", "triaged"), found("cheap"), found("dear"), found("cheaper"), found("note", "spotted", false)];
    const checks = new Map([["cheap", priced("10", "0.1")], ["cheaper", priced("5", "0.2")], ["dear", priced("50", "0.02")]]);
    expect(researchOrder(companies, checks, new Set(["asked", "cheap", "cheaper"])).map((c) => c.securityId)).toEqual(["asked", "dear", "cheaper", "cheap", "note"]);
  });

  it("counts only the profit the last four quarters kept (D-114)", () => {
    const companies = [found("faded"), found("steady"), found("burning")];
    const checks = new Map([["faded", priced("10", "0.1")], ["steady", priced("20", "0.05")], ["burning", priced("10", "-0.1")]]);
    expect(researchOrder(companies, checks).map((c) => c.securityId)).toEqual(["faded", "steady", "burning"]);
    // 10% with 40% of the profit left counts 4%; a cash burn is never made to look smaller.
    const kept = new Map([["faded", toDecimal("0.4")], ["burning", toDecimal("0")]]);
    expect(researchOrder(companies, checks, new Set(), kept).map((c) => c.securityId)).toEqual(["steady", "faded", "burning"]);
  });

  it("keeps the search's order until prices are in", () => {
    expect(researchOrder([found("a"), found("b")], new Map()).map((c) => c.securityId)).toEqual(["a", "b"]);
  });
});

describe("priceCheckLine", () => {
  it("says what the reported profit would give when gains on investments change the figure, and only then", () => {
    const check = priced("197", "0.004") as Exclude<PriceCheck, { missing: string }>;
    expect(priceCheckLine(check)).not.toContain("counted");
    expect(priceCheckLine({ ...check, reportedPe: toDecimal("106") })).toContain("197 times its FY2025 profit (106 times with gains and losses on investments and on businesses sold counted)");
    expect(priceCheckLine({ ...check, reportedPe: toDecimal("197.2") })).not.toContain("counted");
    expect(priceCheckLine({ ...check, reportedPe: null })).toContain("(a loss with gains and losses on investments and on businesses sold counted)");
    expect(priceCheckLine({ ...check, pe: null, lossMaking: true, reportedPe: toDecimal("106") })).toContain("Made a loss in FY2025 before gains on investments and businesses sold (106 times its profit with them counted), and");
    expect(priceCheckLine({ ...check, pe: null, lossMaking: true, reportedPe: null })).toContain("Made a loss in FY2025, and");
  });
});
