import { describe, expect, it } from "vitest";
import { medianOfPasses } from "./forecast-passes";

describe("medianOfPasses", () => {
  it("takes the median per scenario, rescales to 100% and reports the spread", () => {
    // Medians: bear 0.25, base 0.5, bull 0.25 (sum 1, no rescaling).
    const r = medianOfPasses([
      { bear: "0.2", base: "0.5", bull: "0.3" },
      { bear: "0.25", base: "0.55", bull: "0.2" },
      { bear: "0.3", base: "0.45", bull: "0.25" },
    ]);
    expect([r.weights.bear, r.weights.base, r.weights.bull].map(String)).toEqual(["0.25", "0.5", "0.25"]);
    expect([r.spread.bear, r.spread.base, r.spread.bull].map(String)).toEqual(["0.1", "0.1", "0.1"]);
    expect(r.maxSpread.toString()).toBe("0.1");
  });

  it("rescales medians that do not add up, leaving the rounding on base", () => {
    // Medians: bear 0.3, base 0.4, bull 0.2, sum 0.9. Bear 0.3/0.9 = 0.3333, bull 0.2/0.9 = 0.2222, base 1 - both = 0.4445.
    const r = medianOfPasses([
      { bear: "0.3", base: "0.4", bull: "0.3" },
      { bear: "0.2", base: "0.6", bull: "0.2" },
      { bear: "0.4", base: "0.4", bull: "0.2" },
    ]);
    expect([r.weights.bear, r.weights.base, r.weights.bull].map(String)).toEqual(["0.3333", "0.4445", "0.2222"]);
    expect(r.weights.bear.plus(r.weights.base).plus(r.weights.bull).toString()).toBe("1");
    expect(r.maxSpread.toString()).toBe("0.2");
  });

  it("refuses the wrong number of passes and passes that do not add up", () => {
    expect(() => medianOfPasses([{ bear: "0.2", base: "0.5", bull: "0.3" }])).toThrow(/exactly 3/);
    expect(() =>
      medianOfPasses([
        { bear: "0.2", base: "0.5", bull: "0.3" },
        { bear: "0.2", base: "0.5", bull: "0.2" },
        { bear: "0.2", base: "0.5", bull: "0.3" },
      ]),
    ).toThrow(/Pass 2: probabilities must add up/);
  });
});
