import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import { buildScorecard, predictionsFromVersion, resolvePrediction, type FundamentalsPrediction, type ScenarioPrediction, type VersionForPredictions } from ".";

// Made-up figures, worked by hand.
const scenario = (discountRate: string) => ({ discountRate }) as VersionForPredictions["inputs"]["scenarios"]["base"];
const years = (revenue: readonly string[], ebit: readonly string[]) => revenue.map((r, i) => ({ label: `FY${2027 + i}`, revenue: r, ebit: ebit[i]! }));
const output = (valuePerShare: string, revenue: readonly string[], ebit: readonly string[]) =>
  ({ valuePerShare, years: years(revenue, ebit) }) as unknown as VersionForPredictions["outputs"]["scenarios"]["base"];
const version: VersionForPredictions = {
  id: "v1",
  securityId: "s1",
  versionNumber: 2,
  asOf: plainDate("2026-01-05"),
  createdAt: new Date("2026-01-05T01:00:00Z"),
  currency: "AUD",
  inputs: { unit: "1000000", weights: { bear: "0.25", base: "0.5", bull: "0.25" }, scenarios: { bear: scenario("0.1"), base: scenario("0.1"), bull: scenario("0.1") }, riskTier: "growth" },
  outputs: {
    // Revenue and EBIT in millions for FY2027 to FY2029.
    scenarios: {
      bear: output("6", ["70", "75", "80"], ["6", "7", "8"]),
      base: output("10", ["85", "92", "100"], ["9", "10", "12"]),
      bull: output("16", ["95", "108", "120"], ["11", "14", "18"]),
    },
    price: {
      price: "10",
      priceDate: "2026-01-02",
      expectedReturns: [
        { years: 1, expectedValue: "12", annualReturn: "0.2" },
        { years: 3, expectedValue: "13.31", annualReturn: "0.08" },
      ],
      expectedReturnsMethod: 2,
    } as VersionForPredictions["outputs"]["price"],
  },
};

describe("predictionsFromVersion", () => {
  it("records scenario odds on reported results, price convergence and each return from the price date (method 2)", () => {
    const ps = predictionsFromVersion(version);
    expect(ps.map((p) => [p.kind, p.horizonYears, p.resolvesOn, p.resolutionRule.rule, p.resolutionRule.method])).toEqual([
      ["scenario_probabilities", 3, "2029-01-02", "scenario_fundamentals", 2],
      ["price_convergence", 3, "2029-01-02", "scenario_nearest", 2],
      ["expected_return", 1, "2027-01-02", "realised_return", 2],
      ["expected_return", 3, "2029-01-02", "realised_return", 2],
    ]);
    // The third forecast year, in whole units.
    expect((ps[0]!.prediction as FundamentalsPrediction).target).toEqual({
      fiscalPeriod: "FY2029",
      metrics: [
        { metric: "revenue", bear: "80000000", base: "100000000", bull: "120000000" },
        { metric: "ebit", bear: "8000000", base: "12000000", bull: "18000000" },
      ],
    });
    // Bear 6 held flat; base 10 and bull 16 grown 10% a year for 3 years (x 1.331).
    expect((ps[1]!.prediction as ScenarioPrediction).scenarios.map((x) => x.valueAtHorizon)).toEqual(["6", "13.31", "21.296"]);
    expect(ps[0]!.statement).toBe("From valuation version 2: reported results for FY2029 land nearest bear 25.0%, base 50.0%, bull 25.0%.");
    expect(ps[2]!.statement).toBe("From valuation version 2: yearly return over 1 year of 20.0% from 10 AUD if the price reaches the weighted value.");
    expect(ps.every((p) => p.madeOn === "2026-01-02" && p.riskTier === "growth")).toBe(true);
  });

  it("keeps method 1 on expected returns stored before method 2", () => {
    const old = predictionsFromVersion({ ...version, outputs: { ...version.outputs, price: { ...version.outputs.price!, expectedReturnsMethod: undefined } } });
    expect(old.filter((p) => p.kind === "expected_return").map((p) => p.resolutionRule.method)).toEqual([1, 1]);
  });

  it("records nothing without a price or probabilities", () => {
    expect(predictionsFromVersion({ ...version, inputs: { ...version.inputs, weights: undefined } })).toEqual([]);
    expect(predictionsFromVersion({ ...version, outputs: { ...version.outputs, price: null } })).toEqual([]);
  });
});

describe("resolvePrediction", () => {
  const [onResults, onPrice, , threeYear] = predictionsFromVersion(version);
  const facts = {
    close: { date: plainDate("2028-12-31"), close: toDecimal("12.31"), currency: "AUD" },
    splits: [],
    read: { from: plainDate("2026-01-02"), to: plainDate("2028-12-31") },
    dividends: [
      { exDate: plainDate("2027-01-01"), amount: toDecimal("1"), currency: "AUD" },
      { exDate: plainDate("2027-06-01"), amount: toDecimal("5"), currency: "USD" },
    ],
  };
  const reported = [
    { fiscalPeriod: "FY2029", metric: "revenue", value: toDecimal("101000000"), currency: "AUD" },
    { fiscalPeriod: "FY2029", metric: "ebit", value: toDecimal("11000000"), currency: "AUD" },
  ];

  it("scores scenario odds on the reported results nearest a scenario (hand-worked)", () => {
    const r = resolvePrediction(onResults!, plainDate("2029-08-30"), { ...facts, close: null, reported });
    if (r.status !== "resolved") throw new Error(r.reason);
    if (r.outcome.basis !== "fundamentals") throw new Error("expected fundamentals");
    // Base: (1/101 + 1/11) / 2 = 0.050405; bear: (21/101 + 3/11) / 2 = 0.240324; bull: (19/101 + 7/11) / 2 = 0.412241.
    expect(Object.fromEntries(Object.entries(r.outcome.distances).map(([k, v]) => [k, toDecimal(v).toFixed(6)]))).toEqual({ bear: "0.240324", base: "0.050405", bull: "0.412241" });
    expect(r.outcome.nearestScenario).toBe("base");
    expect(r.brierScore!.toString()).toBe("0.375");
    expect(r.resolvedOn).toBe("2029-08-30");
  });

  it("also scores each of three independent passes when the odds are their median (issue #242, hand-worked)", () => {
    const weightPasses = [
      { bear: "0.2", base: "0.5", bull: "0.3" },
      { bear: "0.25", base: "0.55", bull: "0.2" },
      { bear: "0.3", base: "0.45", bull: "0.25" },
    ];
    const [withPasses] = predictionsFromVersion({ ...version, inputs: { ...version.inputs, weightPasses } });
    expect((withPasses!.prediction as FundamentalsPrediction).passes).toEqual(weightPasses);
    const r = resolvePrediction(withPasses!, plainDate("2029-08-30"), { ...facts, close: null, reported });
    if (r.status !== "resolved" || r.outcome.basis !== "fundamentals") throw new Error("expected a fundamentals resolution");
    // Base happened. 0.2²+0.5²+0.3² = 0.38; 0.25²+0.45²+0.2² = 0.305; 0.3²+0.55²+0.25² = 0.455. The median odds score 0.375.
    expect(r.outcome.passBrierScores).toEqual(["0.38", "0.305", "0.455"]);
    expect(r.brierScore!.toString()).toBe("0.375");
  });

  it("waits on scenario odds until the results are recorded, in the forecast's currency", () => {
    expect(resolvePrediction(onResults!, plainDate("2029-08-30"), { ...facts, reported: reported.slice(0, 1) })).toEqual({
      status: "waiting",
      reason: "Waiting for reported ebit for FY2029 in the outcomes store.",
    });
    expect(resolvePrediction(onResults!, plainDate("2029-08-30"), { ...facts, reported: reported.map((r) => ({ ...r, currency: "USD" })) })).toMatchObject({ status: "waiting" });
    expect(resolvePrediction(onResults!, plainDate("2028-01-01"), { ...facts, reported })).toMatchObject({ status: "waiting" });
  });

  it("scores price convergence on the scenario value the price came closest to", () => {
    const r = resolvePrediction(onPrice!, plainDate("2029-01-03"), facts);
    if (r.status !== "resolved") throw new Error(r.reason);
    if (r.outcome.basis === "fundamentals") throw new Error("expected price");
    // 12.31 + 1 dividend = 13.31: the base case. (0.25)^2 + (0.5)^2 + (0.25)^2
    expect(r.outcome.realisedValue).toBe("13.31");
    expect(r.outcome.nearestScenario).toBe("base");
    expect(r.outcome.dividendsSkipped).toBe(1);
    expect(r.brierScore!.toString()).toBe("0.375");
    expect(r.resolvedOn).toBe("2028-12-31");
  });

  it("waits up to 60 days for the dividends to be read, then resolves and says they were not (D-122)", () => {
    const late = { ...facts, read: { ...facts.read, to: plainDate("2028-12-24") } };
    expect(resolvePrediction(onPrice!, plainDate("2029-01-03"), late)).toEqual({ status: "waiting", reason: "Waiting for the dividends up to 2028-12-31 to be read." });
    expect(resolvePrediction(onPrice!, plainDate("2029-01-03"), { ...facts, read: undefined })).toMatchObject({ status: "waiting" });
    expect(resolvePrediction(onPrice!, plainDate("2029-03-03"), late)).toMatchObject({ status: "resolved", outcome: { dividendsUnread: true } });
    expect(resolvePrediction(onPrice!, plainDate("2029-01-03"), facts)).not.toHaveProperty("outcome.dividendsUnread");
  });

  it("measures the realised yearly return against the expected one", () => {
    const r = resolvePrediction(threeYear!, plainDate("2029-01-03"), facts);
    if (r.status !== "resolved") throw new Error(r.reason);
    if (r.outcome.basis === "fundamentals") throw new Error("expected price");
    // 13.31 / 10 over 3 years = 10% a year; expected 8%
    expect(toDecimal(r.outcome.realisedYearlyReturn).toDecimalPlaces(10).toString()).toBe("0.1");
    expect(r.error!.toDecimalPlaces(10).toString()).toBe("0.02");
  });

  it("waits when it is too early, the close is too old or in another currency", () => {
    expect(resolvePrediction(onPrice!, plainDate("2029-01-01"), facts)).toEqual({ status: "waiting", reason: "Resolves on 2029-01-02." });
    expect(resolvePrediction(onPrice!, plainDate("2029-02-01"), { ...facts, close: { ...facts.close, date: plainDate("2028-12-22") } })).toMatchObject({ status: "waiting" });
    expect(resolvePrediction(onPrice!, plainDate("2029-02-01"), { ...facts, close: null })).toMatchObject({ status: "waiting" });
    expect(resolvePrediction(onPrice!, plainDate("2029-02-01"), { ...facts, close: { ...facts.close, currency: "USD" } })).toMatchObject({
      status: "waiting",
      reason: "The latest price is in USD, the prediction in AUD.",
    });
  });

  it("still resolves a method 1 scenario row on price", () => {
    const v1 = { ...onPrice!, kind: "scenario_probabilities" as const, resolutionRule: { rule: "scenario_nearest", description: "old" } };
    expect(resolvePrediction(v1, plainDate("2029-01-03"), facts)).toMatchObject({ status: "resolved", outcome: { nearestScenario: "base" } });
  });
});

describe("buildScorecard", () => {
  it("averages Brier scores on reported results by tier and sector, keeps price convergence apart and sums up return errors", () => {
    const events = [
      { probability: "0.25", happened: false },
      { probability: "0.5", happened: true },
      { probability: "0.25", happened: false },
    ];
    const card = buildScorecard([
      { kind: "scenario_probabilities", horizonYears: 3, riskTier: "growth", sector: "Materials", brierScore: toDecimal("0.375"), error: null, resolved: true, basis: "fundamentals", events },
      { kind: "scenario_probabilities", horizonYears: 3, riskTier: "value", sector: "Materials", brierScore: toDecimal("0.98"), error: null, resolved: true, basis: "fundamentals", events: [] },
      { kind: "price_convergence", horizonYears: 3, riskTier: "value", sector: "Materials", brierScore: toDecimal("0.5"), error: null, resolved: true, basis: "price", events },
      { kind: "scenario_probabilities", horizonYears: 3, riskTier: null, sector: null, brierScore: null, error: null, resolved: false, basis: "fundamentals", events: [] },
      { kind: "expected_return", horizonYears: 1, riskTier: "growth", sector: null, brierScore: null, error: toDecimal("0.1"), resolved: true, basis: null, events: [] },
      { kind: "expected_return", horizonYears: 1, riskTier: "growth", sector: null, brierScore: null, error: toDecimal("-0.3"), resolved: true, basis: null, events: [] },
      { kind: "expected_return", horizonYears: 3, riskTier: "growth", sector: null, brierScore: null, error: null, resolved: false, basis: null, events: [] },
    ]);
    expect(card).toMatchObject({ total: 7, resolved: 5, pending: 2 });
    // Price convergence is kept out of the forecast-accuracy figures.
    expect([card.priceConvergence.count, card.priceConvergence.meanBrier!.toString()]).toEqual([1, "0.5"]);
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
