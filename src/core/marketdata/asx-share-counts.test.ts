import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import { InMemoryRawResponseStore } from "./raw-store";
import { loadAsxShareCounts, shareCountsFrom, yearAgoDay } from "./asx-share-counts";

// Made-up companies.
const report = (day: string, counts: Record<string, string>) => ({ tradeDate: plainDate(day), url: "https://example.com", positions: Object.entries(counts).map(([code, n]) => ({ code, product: code, reportedShort: toDecimal("1"), inIssue: toDecimal(n), percent: toDecimal("0.1") })) });

describe("ASX share counts from ASIC's file (D-180)", () => {
  it("sets this count beside last year's and marks a likely split", () => {
    const counts = shareCountsFrom(["AAA", "BBB", "CCC", "ZZZ"], report("2026-12-23", { AAA: "110", BBB: "500", CCC: "70", DDD: "1" }), report("2025-11-28", { AAA: "100", BBB: "100" }));
    expect([...counts].map(([code, c]) => [code, c.shares.toString(), c.yearBefore?.shares.toString() ?? null, c.maybeSplit])).toEqual([["AAA", "110", "100", false], ["BBB", "500", "100", true], ["CCC", "70", null, false]]);
  });

  it("uses one older file for a whole month", () => {
    expect([yearAgoDay(plainDate("2027-01-02")), yearAgoDay(plainDate("2027-01-31"))]).toEqual(["2026-01-01", "2026-01-01"]);
  });

  it("gives nothing when ASIC does not answer", async () => {
    expect(await loadAsxShareCounts({ store: new InMemoryRawResponseStore(), fetchImpl: async () => new Response("", { status: 404 }) }, ["AAA"], plainDate("2027-01-02"))).toBeNull();
  });
});
