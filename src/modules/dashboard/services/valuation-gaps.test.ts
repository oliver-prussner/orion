import { describe, expect, it } from "vitest";
import type { StoredClose } from "@/core/db/repositories/prices";
import type { LatestIntrinsicValue } from "@/core/db/repositories/valuations";
import { currency, plainDate, toDecimal } from "@/core/finance";
import { valuationGaps } from "./valuation-gaps";

// Made-up securities, values and prices.
const value = (id: string, base: string, low: string, high: string, code = "AUD"): [string, LatestIntrinsicValue] => [
  id,
  { securityId: id, versionId: `v-${id}`, versionNumber: 1, valuePerShare: toDecimal(base), low: toDecimal(low), high: toDecimal(high), currency: currency(code), asOf: plainDate("2026-12-01") },
];
const close = (id: string, price: string, code = "AUD"): [string, StoredClose] => [
  id,
  { securityId: id, date: plainDate("2026-12-17"), close: toDecimal(price), currency: currency(code), provider: "test" },
];
const names = new Map(["A", "B", "C", "D", "E"].map((t) => [t, { ticker: t, name: `Test ${t}` }]));

describe("valuationGaps", () => {
  it("ranks by margin of safety and explains missing gaps (hand-worked)", () => {
    const gaps = valuationGaps(
      new Map([value("A", "10", "8", "12"), value("B", "5", "4", "6"), value("C", "2", "1", "3"), value("D", "4", "3", "5", "USD"), value("E", "1", "1", "1")]),
      new Map([close("A", "6"), close("B", "6"), close("D", "3")]),
      names,
      new Set(["A"]),
      new Set(["B"]),
    );
    expect(gaps.map((g) => [g.securityId, g.assessment?.marginOfSafety.toFixed(4) ?? g.pending])).toEqual([
      ["A", "0.4000"], // (10 - 6) / 10
      ["B", "-0.2000"], // (5 - 6) / 5: price above value
      ["C", "No price loaded yet"],
      ["D", "Price is in AUD, value in USD"],
      ["E", "No price loaded yet"],
    ]);
    expect(gaps[0]!.assessment!.upside.toFixed(4)).toBe("0.6667"); // 10 / 6 - 1
    expect([gaps[0]!.withinRange, gaps[1]!.withinRange]).toEqual([false, true]); // 6 is below A's 8-12, inside B's 4-6
    expect([gaps[0]!.held, gaps[0]!.watched, gaps[1]!.held, gaps[1]!.watched]).toEqual([true, false, false, true]);
    expect(gaps[1]!.assessment!.position).toBe("above_value");
  });
});
