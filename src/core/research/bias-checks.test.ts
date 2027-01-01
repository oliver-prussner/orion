import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import { biasChecks, type BiasInputs } from "./bias-checks";

// Made-up records and prices.
const d = plainDate;
const closes = [
  ["2026-01-02", "10"],
  ["2026-03-02", "8.5"],
  ["2026-04-01", "7.9"],
  ["2026-06-01", "7.5"],
].map(([date, close]) => ({ date: d(date!), close: toDecimal(close!) }));
const base: BiasInputs = { theses: [], buys: [], holds: [], information: [], closes };

describe("biasChecks", () => {
  it("flags a thesis rewritten after a 20% fall with nothing new in between", () => {
    const theses = [
      { id: "t1", versionNumber: 1, createdOn: d("2026-01-02") },
      { id: "t2", versionNumber: 2, createdOn: d("2026-04-01") },
    ];
    const flags = biasChecks({ ...base, theses });
    // 10 to 7.9 is a 21% fall
    expect(flags).toEqual([
      {
        kind: "thesis_after_fall",
        on: "2026-04-01",
        message: "Version 2 of your reasons was written after the price fell 21.0% (10 to 7.9) since v1, with no new research, case against or valuation in between.",
        records: ["t1", "t2"],
      },
    ]);
    // A valuation in between clears it; a note does not.
    expect(biasChecks({ ...base, theses, information: [{ kind: "valuation", date: d("2026-03-15"), label: "v2" }] })).toEqual([]);
    expect(biasChecks({ ...base, theses, information: [{ kind: "note", date: d("2026-03-15"), label: "n" }] })).toHaveLength(1);
  });

  it("flags conviction raised without new research, bear case or valuation, and clears it when there was some", () => {
    // Prices flat: only the conviction check can fire.
    const flat = [{ date: d("2026-01-02"), close: toDecimal("10") }];
    const theses = [
      { id: "t1", versionNumber: 1, createdOn: d("2026-01-02"), conviction: 3 },
      { id: "t2", versionNumber: 2, createdOn: d("2026-02-01"), conviction: 4 },
      { id: "t3", versionNumber: 3, createdOn: d("2026-03-01"), conviction: 2 },
      { id: "t4", versionNumber: 4, createdOn: d("2026-04-01"), conviction: null },
    ];
    expect(biasChecks({ ...base, closes: flat, theses })).toEqual([
      {
        kind: "conviction_without_evidence",
        on: "2026-02-01",
        message: "Conviction went from 3 to 4 of 5 in thesis v2, with no new research, case against or valuation since v1 (2026-01-02).",
        records: ["t1", "t2"],
      },
    ]);
    const withValuation = { ...base, closes: flat, theses, information: [{ kind: "valuation" as const, date: d("2026-01-20"), label: "Valuation v2" }] };
    expect(biasChecks(withValuation)).toEqual([]);
    // A note is not new evidence.
    expect(biasChecks({ ...base, closes: flat, theses, information: [{ kind: "note" as const, date: d("2026-01-20"), label: "Note" }] })).toHaveLength(1);
  });

  it("does not flag a fall under the threshold", () => {
    const theses = [
      { id: "t1", versionNumber: 1, createdOn: d("2026-01-02") },
      { id: "t2", versionNumber: 2, createdOn: d("2026-03-02") }, // 15% fall
    ];
    expect(biasChecks({ ...base, theses })).toEqual([]);
  });

  it("flags buying 10% lower without new information, using trade prices or the close", () => {
    const buys = [
      { id: "b1", source: "trade" as const, date: d("2026-01-02"), price: toDecimal("10.2") },
      { id: "b2", source: "decision" as const, date: d("2026-03-03"), price: null }, // close 8.5: 16.7% lower
    ];
    const [flag] = biasChecks({ ...base, buys });
    expect(flag).toMatchObject({ kind: "averaging_down", on: "2026-03-03", records: ["b1", "b2"] });
    expect(flag!.message).toBe("Bought again on 2026-03-03 at 8.5, 16.7% below the buy on 2026-01-02 at 10.2, with no new research, case against or valuation in between.");
    // A note is not new information (issue #252, same rule as the thesis check); a valuation is.
    expect(biasChecks({ ...base, buys, information: [{ kind: "note", date: d("2026-02-01"), label: "n" }] })).toHaveLength(1);
    expect(biasChecks({ ...base, buys, information: [{ kind: "valuation", date: d("2026-02-01"), label: "v" }] })).toEqual([]);
  });

  it("flags holding 20% below the first buy with no valuation since", () => {
    const buys = [{ id: "b1", source: "trade" as const, date: d("2026-01-02"), price: toDecimal("10") }];
    const holds = [{ id: "h1", decidedOn: d("2026-06-02") }];
    const flags = biasChecks({ ...base, buys, holds });
    expect(flags.map((f) => [f.kind, f.records])).toEqual([["holding_without_revaluing", ["b1", "h1"]]]);
    expect(flags[0]!.message).toContain("25.0% below the first buy (10 to 7.5)");
    expect(biasChecks({ ...base, buys, holds, information: [{ kind: "valuation", date: d("2026-05-01"), label: "v3" }] })).toEqual([]);
  });

  it("flags a position above the policy limit with no sell decision since the last buy", () => {
    const buys = [{ id: "b1", source: "trade" as const, date: d("2026-01-02"), price: toDecimal("10") }];
    const concentration = { weightPercent: toDecimal("23.456"), limitPercent: toDecimal("20"), policyVersion: 2, asOf: d("2026-06-02") };
    const [flag] = biasChecks({ ...base, buys, concentration });
    expect(flag).toEqual({
      kind: "concentration_creep",
      on: "2026-06-02",
      message: "This position is 23.5% of the portfolio, above the 20.0% limit in investment policy v2, with no sell decision since the last buy on 2026-01-02.",
      records: ["b1"],
    });
    // A sell decision after the last buy, or a weight within the limit, clears it.
    expect(biasChecks({ ...base, buys, concentration, sells: [{ id: "s1", decidedOn: d("2026-05-01") }] })).toEqual([]);
    expect(biasChecks({ ...base, buys, concentration: { ...concentration, weightPercent: toDecimal("20") } })).toEqual([]);
  });
});
