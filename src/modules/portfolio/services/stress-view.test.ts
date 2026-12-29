import { describe, expect, it } from "vitest";
import { currency, presetScenarios, stressTest, toDecimal as d, type StressHolding } from "@/core/finance";
import { stressViews } from "./stress-view";

// Made-up holdings, values in AUD.
const holdings: StressHolding[] = [
  { securityId: "us", country: "US", currency: currency("USD"), type: "stock", value: d("2000") },
  { securityId: "au", country: "AU", currency: currency("AUD"), type: "stock", value: d("8000") },
];
const names = { ticker: (id: string) => id.toUpperCase(), source: (_s: string, key: string | null) => key ?? "All markets" };
const views = (linked: string[] = []) => stressViews(presetScenarios(["USD"]).map((s) => stressTest("AUD", holdings, s)), new Set(linked), names);
const find = (id: string, linked?: string[]) => views(linked).find((v) => v.id === id)!;

describe("stressViews", () => {
  it("starts with today, biggest holding first", () => {
    const today = views()[0]!;
    expect([today.id, today.value, today.change]).toEqual(["today", "$10,000", null]);
    expect(today.holdings.map((h) => h.ticker)).toEqual(["AU", "US"]);
  });

  it("says what is lost, by how much and why", () => {
    // ASX -25%: 8000 -> 6000. Total 8000, a loss of 2000 = 20%.
    const v = find("asx-fall-25");
    expect([v.value, v.change, v.percent, v.direction]).toEqual(["$8,000", "lose $2,000", "−20.0%", "down"]);
    expect(v.drivers).toBe("Most of the fall comes from AU (100%).");
    expect(v.holdings.map((h) => h.why)).toEqual(["−25.0%, AU", null]);
  });

  it("names no market when every share falls", () => {
    expect(find("market-fall-20").holdings.map((h) => h.why)).toEqual(["−20.0%", "−20.0%"]);
  });

  it("draws every scenario on one scale", () => {
    // Longest bar is AU at 8000 = 100; after a 25% fall it is 75. US at 2000 = 25.
    const v = find("asx-fall-25");
    expect(v.holdings.map((h) => [h.now, h.after])).toEqual([
      [100, 75],
      [25, 25],
    ]);
  });

  it("calls gold not known, not zero, when nothing is linked to it", () => {
    expect([find("gold-fall-25").percent, find("gold-fall-25").direction]).toEqual(["Not known", "unknown"]);
    expect(find("gold-fall-25", ["commodity:gold"]).direction).toBe("flat");
  });

  it("has nothing to draw without results", () => {
    expect(stressViews([], new Set(), names)).toEqual([]);
  });
});
