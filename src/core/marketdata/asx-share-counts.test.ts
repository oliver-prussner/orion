import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import { InMemoryRawResponseStore } from "./raw-store";
import { loadAsxShareCounts, monthAgoDay, shareChangesFrom, shareCountsFrom, shareMoves, yearAgoDay } from "./asx-share-counts";

// Made-up companies.
const report = (day: string, counts: Record<string, string>) => ({ tradeDate: plainDate(day), url: "https://example.com", positions: Object.entries(counts).map(([code, n]) => ({ code, product: code, reportedShort: toDecimal("1"), inIssue: toDecimal(n), percent: toDecimal("0.1") })) });

describe("ASX share counts from ASIC's file (D-180)", () => {
  it("sets this count beside last year's and marks a likely split", () => {
    const counts = shareCountsFrom(["AAA", "BBB", "CCC", "ZZZ"], report("2026-12-23", { AAA: "110", BBB: "500", CCC: "70", DDD: "1" }), report("2025-11-28", { AAA: "100", BBB: "100" }));
    expect([...counts].map(([code, c]) => [code, c.shares.toString(), c.yearBefore?.shares.toString() ?? null, c.maybeSplit])).toEqual([["AAA", "110", "100", false], ["BBB", "500", "100", true], ["CCC", "70", null, false]]);
  });

  it("lists real changes, the largest fall first, without splits, funds or a code that changed hands", () => {
    const named = (day: string, rows: [code: string, name: string, n: number][]) => ({ ...report(day, {}), positions: rows.map(([code, product, n]) => ({ code, product, reportedShort: toDecimal("1"), inIssue: toDecimal(n), percent: toDecimal("0.1") })) });
    const changes = shareChangesFrom(
      named("2026-12-23", [["AAA", "ALPHA LTD ORDINARY", 90], ["BBB", "BETA LTD ORDINARY", 500], ["CCC", "GAMMA FUND UNITS", 50], ["DDD", "DELTA GROUP STAPLED", 130], ["EEE", "EPSILON LTD ORDINARY", 80], ["FFF", "NEW ONE LTD ORDINARY", 10]]),
      named("2025-12-31", [["AAA", "ALPHA LTD ORDINARY", 100], ["BBB", "BETA LTD ORDINARY", 100], ["CCC", "GAMMA FUND UNITS", 100], ["DDD", "DELTA GROUP STAPLED", 100], ["EEE", "OTHER LTD ORDINARY", 100]]),
      named("2026-09-30", [["AAA", "ALPHA LTD ORDINARY", 96]]),
    );
    expect(changes.map((c) => [c.ticker, c.name, c.change.toString(), c.recent?.toFixed(4) ?? null])).toEqual([["AAA", "ALPHA LTD", "-0.1", "-0.0625"], ["DDD", "DELTA GROUP", "0.3", null]]);
  });

  it("uses one older file for a whole month", () => {
    expect([yearAgoDay(plainDate("2027-01-02")), yearAgoDay(plainDate("2027-01-31"))]).toEqual(["2026-01-01", "2026-01-01"]);
  });

  it("tells each move of 2% or more once (D-182)", () => {
    const named = (day: string, counts: Record<string, number>) => { const r = report(day, Object.fromEntries(Object.entries(counts).map(([c, n]) => [c, String(n)]))); return { ...r, positions: r.positions.map((p) => ({ ...p, product: `${p.code} LTD ${p.code === "FFF" ? "UNITS" : "ORDINARY"}` })) }; };
    const older = named("2026-11-30", { AAA: 100, BBB: 100, CCC: 100, DDD: 100, EEE: 100, FFF: 100 });
    const now = named("2026-12-23", { AAA: 107, BBB: 101, CCC: 97, DDD: 1000, EEE: 110, FFF: 150 });
    const moves = shareMoves(["AAA", "BBB", "CCC", "DDD", "EEE", "FFF"], now, older, new Map([["EEE", { shares: toDecimal(109), on: plainDate("2026-12-10") }], ["AAA", { shares: toDecimal(107), on: plainDate("2026-11-02") }]]));
    expect(moves.map((m) => [m.ticker, m.change.toString(), m.large, m.split])).toEqual([["AAA", "0.07", true, false], ["CCC", "-0.03", false, false], ["DDD", "9", true, true]]);
    expect([monthAgoDay(plainDate("2027-01-02")), monthAgoDay(plainDate("2027-03-31"))]).toEqual(["2026-12-01", "2027-02-01"]);
  });

  it("gives nothing when ASIC does not answer", async () => {
    expect(await loadAsxShareCounts({ store: new InMemoryRawResponseStore(), fetchImpl: async () => new Response("", { status: 404 }) }, ["AAA"], plainDate("2027-01-02"))).toBeNull();
  });
});
