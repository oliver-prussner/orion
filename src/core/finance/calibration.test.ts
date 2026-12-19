import { describe, expect, it } from "vitest";
import { annualisedReturn, brierScore, calibrationBuckets, meanScore, nearestOnFundamentals, nearestOutcome, PredictionScoringError, realisedValuePerShare, summariseErrors } from "./calibration";
import { plainDate } from "./dates";

// Expected values worked by hand.
describe("brierScore", () => {
  it("sums squared gaps between probabilities and what happened", () => {
    // (0.25-0)^2 + (0.5-1)^2 + (0.25-0)^2 = 0.0625 + 0.25 + 0.0625
    expect(brierScore(["0.25", "0.5", "0.25"], 1).toString()).toBe("0.375");
    // (0.2-1)^2 + 0.3^2 + 0.5^2 = 0.64 + 0.09 + 0.25
    expect(brierScore(["0.2", "0.3", "0.5"], 0).toString()).toBe("0.98");
  });

  it("is 0 when certain and right, 2 when certain and wrong", () => {
    expect(brierScore(["0", "1", "0"], 1).toString()).toBe("0");
    expect(brierScore(["1", "0"], 1).toString()).toBe("2");
  });

  it("refuses probabilities that do not add to 100% or an unknown outcome", () => {
    expect(() => brierScore(["0.5", "0.4"], 0)).toThrow(PredictionScoringError);
    expect(() => brierScore(["0.5", "0.5"], 2)).toThrow("one of the predicted outcomes");
    expect(() => brierScore(["1"], 0)).toThrow("at least two");
  });
});

describe("calibrationBuckets", () => {
  it("groups events by probability and counts how often they happened", () => {
    const buckets = calibrationBuckets([
      { probability: "0.25", happened: true },
      { probability: "0.25", happened: false },
      { probability: "0.3", happened: false },
      { probability: "0.35", happened: false },
      { probability: "1", happened: true },
    ]);
    expect(buckets).toHaveLength(10);
    expect(buckets[2]).toMatchObject({ count: 2 });
    expect(buckets[2]!.from.toString()).toBe("0.2");
    expect(buckets[2]!.meanProbability!.toString()).toBe("0.25");
    expect(buckets[2]!.observedFrequency!.toString()).toBe("0.5");
    expect(buckets[3]!.count).toBe(2);
    expect(buckets[3]!.meanProbability!.toString()).toBe("0.325");
    expect(buckets[3]!.observedFrequency!.toString()).toBe("0");
    expect(buckets[9]!.count).toBe(1);
    expect(buckets[9]!.to.toString()).toBe("1");
    expect(buckets[0]!.meanProbability).toBeNull();
  });
});

describe("meanScore", () => {
  it("averages scores", () => {
    expect(meanScore(["0.375", "0.98"])!.toString()).toBe("0.6775");
    expect(meanScore([])).toBeNull();
  });
});

describe("realisedValuePerShare", () => {
  it("counts splits and dividends inside the window only", () => {
    const r = realisedValuePerShare(
      "6",
      plainDate("2026-01-01"),
      plainDate("2029-01-01"),
      [
        { exDate: plainDate("2027-06-01"), from: "1", to: "2" },
        { exDate: plainDate("2029-02-01"), from: "1", to: "3" }, // after the end
      ],
      [
        { exDate: plainDate("2026-01-01"), amount: "9" }, // on the start date: not received
        { exDate: plainDate("2026-06-01"), amount: "0.5" }, // 1 share
        { exDate: plainDate("2028-06-01"), amount: "0.3" }, // 2 shares after the split
      ],
    );
    // 2 shares x 6 = 12; dividends 0.5 + 0.6 = 1.1
    expect(r.shares.toString()).toBe("2");
    expect(r.priceValue.toString()).toBe("12");
    expect(r.dividends.toString()).toBe("1.1");
    expect(r.total.toString()).toBe("13.1");
  });

  it("pays a dividend on the shares after a split on the same ex date", () => {
    const d = plainDate("2027-01-01");
    const r = realisedValuePerShare("1", plainDate("2026-01-01"), plainDate("2028-01-01"), [{ exDate: d, from: "1", to: "4" }], [{ exDate: d, amount: "0.1" }]);
    expect(r.dividends.toString()).toBe("0.4");
  });
});

describe("annualisedReturn", () => {
  it("takes the yearly rate that compounds start into end", () => {
    // 10 x 1.1^3 = 13.31
    expect(annualisedReturn("10", "13.31", 3).toDecimalPlaces(10).toString()).toBe("0.1");
    expect(annualisedReturn("10", "5", 1).toString()).toBe("-0.5");
    expect(annualisedReturn("10", "0", 3).toString()).toBe("-1");
    expect(() => annualisedReturn("0", "1", 1)).toThrow(PredictionScoringError);
  });
});

describe("nearestOutcome", () => {
  it("picks the closest value, earlier on a tie", () => {
    expect(nearestOutcome(["8", "10", "14"], "11.5")).toBe(1);
    expect(nearestOutcome(["8", "10", "14"], "30")).toBe(2);
    expect(nearestOutcome(["8", "10"], "9")).toBe(0);
  });
});

describe("summariseErrors", () => {
  it("gives the mean and mean absolute error", () => {
    const s = summariseErrors(["0.1", "-0.3"]);
    expect(s.count).toBe(2);
    expect(s.meanError!.toString()).toBe("-0.1");
    expect(s.meanAbsoluteError!.toString()).toBe("0.2");
    expect(summariseErrors([])).toEqual({ count: 0, meanError: null, meanAbsoluteError: null });
  });
});

describe("nearestOnFundamentals", () => {
  // Reported revenue 100, EBIT 20. Bear: (20/100 + 10/20) / 2 = 0.35; base: (5/100 + 2/20) / 2 = 0.075; bull: (30/100 + 10/20) / 2 = 0.4.
  it("picks the scenario with the smallest mean relative gap", () => {
    const r = nearestOnFundamentals([["80", "10"], ["105", "22"], ["130", "30"]], ["100", "20"]);
    expect(r.index).toBe(1);
    expect(r.distances.map((d) => d.toFixed(3))).toEqual(["0.350", "0.075", "0.400"]);
  });

  it("skips a reported figure of zero and keeps the first scenario on a tie", () => {
    const r = nearestOnFundamentals([["5", "18"], ["-5", "22"]], ["0", "20"]);
    expect(r.distances.map((d) => d.toFixed(2))).toEqual(["0.10", "0.10"]);
    expect(r.index).toBe(0);
  });

  it("refuses missing figures or all-zero results", () => {
    expect(() => nearestOnFundamentals([], ["1"])).toThrow(PredictionScoringError);
    expect(() => nearestOnFundamentals([["1"]], ["1", "2"])).toThrow(PredictionScoringError);
    expect(() => nearestOnFundamentals([["1"]], ["0"])).toThrow(PredictionScoringError);
  });
});
