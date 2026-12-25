import { describe, expect, it } from "vitest";
import { backtestTable, testedEffect, testedSummary } from "./signal-backtest-results";

describe("Orion's test of its rules on past data", () => {
  it("starts an estimate from the tested average, one error nearer zero", () => {
    // Large companies filing late, 12 months: -0.1477 + 0.0324.
    expect(testedEffect("late_report", "large")![12].toString()).toBe("-0.1153");
    // Medium companies' insiders buying: -0.0147 is within one error (0.0279).
    expect(testedEffect("insider_buying", "medium")![12].toString()).toBe("0");
    expect(testedEffect("class_action", "large")).toBeNull();
  });

  it("says what was tested, on how many cases, and how the group did", () => {
    const text = testedSummary("late_report", "large")!;
    expect(text).toContain("345 past cases at US companies worth US$2 billion or more");
    // The group: -14.8% less -11.9% is -2.8%.
    expect(text).toMatch(/-4\.0% against the S&P 500 after 3 months and -14\.8% after 12; 34% beat it over the year\. .*-2\.8%/);
    expect(testedSummary("short_interest_rising", "large")).toBeNull();
  });

  it("marks a gap that could be chance", () => {
    const rows = backtestTable();
    expect(rows).toHaveLength(24);
    const clear = (kind: string, size: RegExp) => rows.find((r) => r.kind === kind && size.test(r.size) && r.months === 12)!.clear;
    expect([clear("late_report", /under/), clear("insider_buying", /billion or more/)]).toEqual([true, false]);
  });
});
