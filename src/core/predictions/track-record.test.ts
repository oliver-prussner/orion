import { describe, expect, it } from "vitest";
import { toDecimal } from "@/core/finance";
import { adjustedReturn, buildTrackRecord, mostLikelyHappened, returnAdjustment, type TrackRecordRow } from "./track-record";

// Made-up ledger rows.
const ret = (method: TrackRecordRow["method"], sector: string | null, error: string | null): TrackRecordRow => ({
  method,
  sector,
  kind: "expected_return",
  resolved: error !== null,
  error: error === null ? null : toDecimal(error),
  events: [],
  brierScore: null,
  basis: null,
});
const scen = (method: TrackRecordRow["method"], sector: string, closest: "bear" | "base" | "bull", brier: string): TrackRecordRow => ({
  method,
  sector,
  kind: "scenario_probabilities",
  resolved: true,
  error: null,
  events: [
    { probability: "0.25", happened: closest === "bear" },
    { probability: "0.5", happened: closest === "base" },
    { probability: "0.25", happened: closest === "bull" },
  ],
  brierScore: toDecimal(brier),
  basis: "fundamentals",
});

const rows: TrackRecordRow[] = [
  ret("dcf", "Materials", "-0.10"),
  ret("dcf", "Materials", "-0.05"),
  ret("dcf", "Materials", "-0.06"),
  ret("dcf", "Technology", "0.02"),
  ret("dcf", "Technology", null),
  ret("risked_nav", "Materials", "-0.20"),
  scen("dcf", "Materials", "base", "0.375"),
  scen("dcf", "Materials", "bear", "1.125"),
];

describe("forecast track record", () => {
  it("groups by method and sector with bias, error size and how often the most likely scenario came closest", () => {
    const record = buildTrackRecord(rows);
    const by = Object.fromEntries(record.map((g) => [g.key, g]));
    // DCF in Materials: errors -10, -5, -6 points -> bias -7, mean absolute 7.
    expect(by["dcf · Materials"]!.returns.count).toBe(3);
    expect(by["dcf · Materials"]!.returns.bias!.toString()).toBe("-0.07");
    expect(by["dcf · Materials"]!.returns.meanAbsoluteError!.toString()).toBe("0.07");
    // Base case (50%) came closest once out of two: hit rate 50%, mean Brier 0.75.
    expect(by["dcf · Materials"]!.scenarios).toMatchObject({ count: 2, hits: 1 });
    expect(by["dcf · Materials"]!.scenarios.hitRate!.toString()).toBe("0.5");
    expect(by["dcf · Materials"]!.scenarios.meanBrier!.toString()).toBe("0.75");
    // DCF overall: -10, -5, -6, +2 -> bias -4.75 points.
    expect(by.dcf!.returns.bias!.toString()).toBe("-0.0475");
    expect(by.all!.returns.count).toBe(5);
    // No group for a combination with nothing resolved.
    expect(by["risked_nav · Technology"]).toBeUndefined();
  });

  it("adjusts from the most specific group with enough record, shrunk by credibility", () => {
    const record = buildTrackRecord(rows);
    const a = returnAdjustment(record, "dcf", "Materials");
    if (a.status !== "adjusted") throw new Error("expected an adjustment");
    // n = 3, credibility 3 / 13 = 0.230769; shift -0.07 x 0.230769 = -0.016154.
    expect(a.basis).toBe("dcf · Materials");
    expect(a.credibility.toFixed(6)).toBe("0.230769");
    expect(a.shift.toFixed(6)).toBe("-0.016154");
    expect(adjustedReturn("0.15", a).toFixed(6)).toBe("0.133846");
    expect(a.note).toContain("overestimated the yearly return by 7.0 points");
    // Technology has one resolved forecast, so DCF overall (4) is used.
    const t = returnAdjustment(record, "dcf", "Technology");
    expect(t.status === "adjusted" && t.basis).toBe("dcf");
    // The explorer method has one, and so falls back to everything (5).
    const e = returnAdjustment(record, "risked_nav", "Materials");
    expect(e.status === "adjusted" && e.basis).toBe("all");
  });

  it("says plainly when there is not enough record and leaves the forecast alone", () => {
    const a = returnAdjustment(buildTrackRecord([ret("dcf", null, "-0.1")]), "dcf", null);
    expect(a.status).toBe("no_record");
    expect(adjustedReturn("0.15", a).toString()).toBe("0.15");
  });

  it("knows when the most likely scenario came closest", () => {
    expect(mostLikelyHappened([])).toBeNull();
    expect(mostLikelyHappened([{ probability: "0.5", happened: true }, { probability: "0.5", happened: false }])).toBe(true);
    expect(mostLikelyHappened([{ probability: "0.3", happened: true }, { probability: "0.7", happened: false }])).toBe(false);
  });
});
