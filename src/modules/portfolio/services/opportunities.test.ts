import { describe, expect, it } from "vitest";
import { plainDate, toDecimal as d } from "@/core/finance";
import { opportunityView, type OpportunityRow } from "./opportunities";

// Made-up securities and figures.
const row = (label: string, held: boolean, expected: OpportunityRow["expected"]): OpportunityRow => ({ securityId: label, label, name: `${label} Ltd`, held, expected, thesis: undefined });
const valued = (er: string | null, down: string | null, reason: string | null = null) => ({
  expectedReturn: er === null ? null : d(er),
  downside: down === null ? null : d(down),
  riskTier: null,
  versionNumber: 1,
  valuedOn: plainDate("2026-12-01"),
  priceDate: plainDate("2026-12-01"),
  rebased: false,
  reason,
});

describe("opportunityView", () => {
  it("ranks valued securities and explains the unranked ones", () => {
    const view = opportunityView(
      [row("AAA", true, valued("0.04", "0.3")), row("BBB", false, valued("0.15", "0.2")), row("CCC", false, null), row("DDD", true, valued(null, null, "No probabilities.")), { ...row("EEE", true, null), isFund: true }],
      d(10),
    );
    expect(view.ranking.ranked.map((r) => [r.label, r.meetsRequired, r.betterAlternatives])).toEqual([
      ["BBB", true, []],
      ["AAA", false, ["BBB"]],
    ]);
    expect(view.ranking.unranked.map((u) => [u.label, u.unrankedReason])).toEqual([
      ["DDD", "No probabilities."],
      ["EEE", "An index fund: Orion values companies only, so it is never ranked."],
      ["CCC", "No valuation saved yet."],
    ]);
    expect(view.rows.get("AAA")!.name).toBe("AAA Ltd");
  });

  it("ranks scored opportunities first, highest score first, and keeps the better-on-both-counts check on return and downside", () => {
    const scored = (r: OpportunityRow, value: string | null): OpportunityRow => ({ ...r, score: { value: value === null ? null : d(value), action: "wait_for_price", asOf: "2026-12-19" } });
    const view = opportunityView(
      [
        scored(row("AAA", true, valued("0.04", "0.3")), "70"),
        scored(row("BBB", false, valued("0.15", "0.2")), "55"),
        row("CCC", false, valued("0.30", "0.1")),
        scored(row("DDD", false, valued("0.20", "0.4")), null),
      ],
      d(10),
    );
    // Scored first (AAA 70, BBB 55), then unscored by expected return (CCC 30%, DDD 20%; DDD's evidence was insufficient).
    expect(view.ranking.ranked.map((r) => [r.label, r.rank, r.betterAlternatives])).toEqual([
      ["AAA", 1, ["BBB", "CCC"]],
      ["BBB", 2, []],
      ["CCC", 3, []],
      ["DDD", 4, []],
    ]);
  });

  it("says which alternatives still win once selling is taxed", () => {
    // Keeping at 4% for 3 years is 1.124864. After 12.5% tax: 1.124864 / 0.875 = 1.28556, a cube root of 1.0873.
    const view = opportunityView(
      [row("AAA", true, valued("0.04", "0.3")), row("BBB", false, valued("0.15", "0.2")), row("CCC", false, valued("0.08", "0.2")), row("DDD", true, valued("0.03", "0.3"))],
      null,
      new Map([["AAA", d("0.125")], ["BBB", d("0.1")], ["DDD", d("-0.02")]]),
    );
    expect([...view.swaps.keys()]).toEqual(["AAA"]);
    expect([view.swaps.get("AAA")!.needs.toFixed(4), view.swaps.get("AAA")!.clear]).toEqual(["0.0873", ["BBB"]]);
  });
});
