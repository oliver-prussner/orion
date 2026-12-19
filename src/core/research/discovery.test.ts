import { describe, expect, it } from "vitest";
import { toDecimal } from "@/core/finance";
import { coverageTier, parseCriterion, runScreen, ScreenError, type ScreenRow } from "./discovery";

describe("coverageTier", () => {
  const none = { held: false, watched: false, publishedResearch: false, valued: false };

  it("covers a security with published research and a valuation, held or not", () => {
    expect(coverageTier({ ...none, publishedResearch: true, valued: true })).toEqual({ tier: "covered", missing: [] });
  });

  it("monitors a held or watched security and says what full coverage needs", () => {
    expect(coverageTier({ ...none, held: true, publishedResearch: true })).toEqual({ tier: "monitored", missing: ["a valuation"] });
    expect(coverageTier({ ...none, watched: true }).missing).toEqual(["published research", "a valuation"]);
  });

  it("leaves everything else in the universe", () => {
    expect(coverageTier({ ...none, valued: true })).toEqual({ tier: "universe", missing: ["a place on a watchlist", "published research"] });
  });
});

describe("runScreen", () => {
  const d = (v: string) => ({ value: toDecimal(v) });
  const rows: ScreenRow[] = [
    { securityId: "A", values: new Map([["roic", d("0.10")], ["debt_to_equity", d("0.2")]]) },
    { securityId: "B", values: new Map([["roic", d("0.20")], ["debt_to_equity", d("0.5")]]) },
    { securityId: "C", values: new Map([["roic", { value: null, reason: "No statements stored" }]]) },
    { securityId: "D", values: new Map([["roic", d("0.15")], ["debt_to_equity", d("0.5")]]) },
  ];
  const known = new Set(["roic", "debt_to_equity"]);
  const criteria = [parseCriterion("roic:at_least:0.15"), parseCriterion("debt_to_equity:at_most:0.5")];

  it("shows every criterion per security and puts full passes first, thresholds inclusive", () => {
    const r = runScreen(rows, criteria, known);
    expect(r.map((x) => [x.securityId, x.passedCount, x.passedAll])).toEqual([
      ["B", 2, true],
      ["D", 2, true],
      ["A", 1, false],
      ["C", 0, false],
    ]);
    const c = r[3]!;
    expect(c.results[0]!.value).toEqual({ value: null, reason: "No statements stored" });
    expect(c.results[1]!.value).toEqual({ value: null, reason: "No data" });
  });

  it("refuses unknown fields and empty or overlong screens", () => {
    expect(() => runScreen(rows, [], known)).toThrow(ScreenError);
    expect(() => runScreen(rows, [parseCriterion("pe:at_most:10")], known)).toThrow(/Unknown field/);
    expect(() => runScreen(rows, Array(9).fill(criteria[0]), known)).toThrow(/at most 8/);
  });
});

describe("parseCriterion", () => {
  it("reads field, operator and threshold", () => {
    const c = parseCriterion("valuation_gap:at_least:-0.25");
    expect([c.field, c.operator, c.threshold.toString()]).toEqual(["valuation_gap", "at_least", "-0.25"]);
  });

  it("refuses anything else", () => {
    expect(() => parseCriterion("roic:over:1")).toThrow(/at_least or at_most/);
    expect(() => parseCriterion("roic:at_least:1e3")).toThrow(/not a number/);
    expect(() => parseCriterion("roic:at_least")).toThrow(/not a criterion/);
  });
});
