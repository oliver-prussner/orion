import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import { buildScorecard, predictionsFromVersion, resolvePrediction, type ScenarioPrediction, type VersionForPredictions } from ".";

// Made-up figures, worked by hand.
const scenario = (discountRate: string) => ({ discountRate }) as VersionForPredictions["inputs"]["scenarios"]["base"];
const output = (valuePerShare: string) => ({ valuePerShare }) as VersionForPredictions["outputs"]["scenarios"]["base"];
const version: VersionForPredictions = {
  id: "v1",
  securityId: "s1",
  versionNumber: 2,
  asOf: plainDate("2026-01-05"),
  createdAt: new Date("2026-01-05T01:00:00Z"),
  currency: "AUD",
  inputs: { weights: { bear: "0.25", base: "0.5", bull: "0.25" }, scenarios: { bear: scenario("0.1"), base: scenario("0.1"), bull: scenario("0.1") }, riskTier: "growth" },
  outputs: {
    scenarios: { bear: output("6"), base: output("10"), bull: output("16") },
    price: { price: "10", priceDate: "2026-01-02", expectedReturns: [{ years: 1, expectedValue: "12", annualReturn: "0.2" }, { years: 3, expectedValue: "13.31", annualReturn: "0.08" }] } as VersionForPredictions["outputs"]["price"],
  },
};

describe("predictionsFromVersion", () => {
  it("records the scenario probabilities and each expected return from the price date", () => {
    const ps = predictionsFromVersion(version);
    expect(ps.map((p) => [p.kind, p.horizonYears, p.resolvesOn])).toEqual([
      ["scenario_probabilities", 3, "2029-01-02"],
      ["expected_return", 1, "2027-01-02"],
      ["expected_return", 3, "2029-01-02"],
    ]);
    const s = ps[0]!.prediction as ScenarioPrediction;
    // 6, 10, 16 grown 10% a year for 3 years (x 1.331)
    expect(s.scenarios.map((x) => x.valueAtHorizon)).toEqual(["7.986", "13.31", "21.296"]);
    expect(ps[0]!.statement).toBe("From valuation version 2: over 3 years, bear 25.0%, base 50.0%, bull 25.0%.");
    expect(ps[1]!.statement).toBe("From valuation version 2: expected yearly return over 1 year of 20.0% from 10 AUD.");
    expect(ps.every((p) => p.madeOn === "2026-01-02" && p.riskTier === "growth")).toBe(true);
  });

  it("records nothing without a price or probabilities", () => {
    expect(predictionsFromVersion({ ...version, inputs: { ...version.inputs, weights: undefined } })).toEqual([]);
    expect(predictionsFromVersion({ ...version, outputs: { ...version.outputs, price: null } })).toEqual([]);
  });
});

describe("resolvePrediction", () => {
  const [scenarios, , threeYear] = predictionsFromVersion(version);
  const facts = {
    close: { date: plainDate("2028-12-31"), close: toDecimal("12.31"), currency: "AUD" },
    splits: [],
    dividends: [
      { exDate: plainDate("2027-01-01"), amount: toDecimal("1"), currency: "AUD" },
      { exDate: plainDate("2027-06-01"), amount: toDecimal("5"), currency: "USD" },
    ],
  };

  it("scores the scenario that came closest with the Brier score", () => {
    const r = resolvePrediction(scenarios!, plainDate("2029-01-03"), facts);
    expect(r.status).toBe("resolved");
    if (r.status !== "resolved") return;
    // 12.31 + 1 dividend = 13.31: the base case. (0.25)^2 + (0.5)^2 + (0.25)^2
    expect(r.outcome.realisedValue).toBe("13.31");
    expect(r.outcome.nearestScenario).toBe("base");
    expect(r.outcome.dividendsSkipped).toBe(1);
    expect(r.brierScore!.toString()).toBe("0.375");
    expect(r.resolvedOn).toBe("2028-12-31");
  });

  it("measures the realised yearly return against the expected one", () => {
    const r = resolvePrediction(threeYear!, plainDate("2029-01-03"), facts);
    if (r.status !== "resolved") throw new Error(r.reason);
    // 13.31 / 10 over 3 years = 10% a year; expected 8%
    expect(toDecimal(r.outcome.realisedYearlyReturn).toDecimalPlaces(10).toString()).toBe("0.1");
    expect(r.error!.toDecimalPlaces(10).toString()).toBe("0.02");
  });

  it("waits when it is too early, the close is too old or in another currency", () => {
    expect(resolvePrediction(scenarios!, plainDate("2029-01-01"), facts)).toEqual({ status: "waiting", reason: "Resolves on 2029-01-02." });
    expect(resolvePrediction(scenarios!, plainDate("2029-02-01"), { ...facts, close: { ...facts.close, date: plainDate("2028-12-22") } })).toMatchObject({ status: "waiting" });
    expect(resolvePrediction(scenarios!, plainDate("2029-02-01"), { ...facts, close: null })).toMatchObject({ status: "waiting" });
    expect(resolvePrediction(scenarios!, plainDate("2029-02-01"), { ...facts, close: { ...facts.close, currency: "USD" } })).toMatchObject({
      status: "waiting",
      reason: "The stored close is in USD, the prediction in AUD.",
    });
  });
});

describe("buildScorecard", () => {
  it("averages Brier scores by tier and sector and sums up return errors", () => {
    const events = [
      { probability: "0.25", happened: false },
      { probability: "0.5", happened: true },
      { probability: "0.25", happened: false },
    ];
    const card = buildScorecard([
      { kind: "scenario_probabilities", horizonYears: 3, riskTier: "growth", sector: "Materials", brierScore: toDecimal("0.375"), error: null, resolved: true, events },
      { kind: "scenario_probabilities", horizonYears: 3, riskTier: "value", sector: "Materials", brierScore: toDecimal("0.98"), error: null, resolved: true, events: [] },
      { kind: "scenario_probabilities", horizonYears: 3, riskTier: null, sector: null, brierScore: null, error: null, resolved: false, events: [] },
      { kind: "expected_return", horizonYears: 1, riskTier: "growth", sector: null, brierScore: null, error: toDecimal("0.1"), resolved: true, events: [] },
      { kind: "expected_return", horizonYears: 1, riskTier: "growth", sector: null, brierScore: null, error: toDecimal("-0.3"), resolved: true, events: [] },
      { kind: "expected_return", horizonYears: 3, riskTier: "growth", sector: null, brierScore: null, error: null, resolved: false, events: [] },
    ]);
    expect(card).toMatchObject({ total: 6, resolved: 4, pending: 2 });
    expect(card.probabilities.count).toBe(2);
    expect(card.probabilities.meanBrier!.toString()).toBe("0.6775");
    expect(card.byRiskTier.map((g) => [g.group, g.count, g.meanBrier!.toString()])).toEqual([
      ["growth", 1, "0.375"],
      ["value", 1, "0.98"],
    ]);
    expect(card.bySector.map((g) => [g.group, g.count, g.meanBrier!.toString()])).toEqual([["Materials", 2, "0.6775"]]);
    expect(card.calibration[2]!.count).toBe(2);
    expect(card.calibration[5]!.observedFrequency!.toString()).toBe("1");
    expect(card.returnsByHorizon.map((h) => [h.horizonYears, h.count, h.meanError?.toString() ?? null])).toEqual([
      [1, 2, "-0.1"],
      [3, 0, null],
    ]);
  });
});
