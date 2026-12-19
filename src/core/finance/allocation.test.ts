import { describe, expect, it } from "vitest";
import { allocationBy, concentration } from "./allocation";
import { toDecimal as d } from "./decimal";

// Hand-worked golden values with made-up holdings.
describe("allocationBy", () => {
  it("sums by key, weights by total, largest first with ties by key", () => {
    const rows = allocationBy(
      [
        { s: "Banks", value: d("3000") },
        { s: "Miners", value: d("5000") },
        { s: "Banks", value: d("1000") },
        { s: "Energy", value: d("1000") },
      ],
      (x) => x.s,
    );
    // Total 10000: Miners 0.5, Banks 0.4, Energy 0.1.
    expect(rows.map((r) => [r.key, r.value.toString(), r.weight.toString()])).toEqual([
      ["Miners", "5000", "0.5"],
      ["Banks", "4000", "0.4"],
      ["Energy", "1000", "0.1"],
    ]);
    const tie = allocationBy([{ k: "b", value: d("1") }, { k: "a", value: d("1") }], (x) => x.k);
    expect(tie.map((r) => r.key)).toEqual(["a", "b"]);
  });

  it("gives zero weights when everything is zero and rejects negatives", () => {
    expect(allocationBy([{ k: "a", value: d("0") }], (x) => x.k)[0]!.weight.toString()).toBe("0");
    expect(allocationBy([], () => "x")).toEqual([]);
    expect(() => allocationBy([{ k: "a", value: d("-1") }], (x) => x.k)).toThrow(RangeError);
  });
});

describe("concentration (golden)", () => {
  it("measures largest, top five, HHI and effective holdings", () => {
    // Values 40, 20, 10, 10, 10, 5, 5 (total 100).
    // Largest 0.4; top five 0.9; HHI = .16 + .04 + .01*3 + .0025*2 = 0.235; effective = 1/0.235 = 4.2553...
    const c = concentration(["10", "40", "5", "20", "10", "10", "5"].map(d))!;
    expect(c.holdings).toBe(7);
    expect(c.largest.toString()).toBe("0.4");
    expect(c.topFive.toString()).toBe("0.9");
    expect(c.hhi.toString()).toBe("0.235");
    expect(c.effectiveHoldings.toFixed(4)).toBe("4.2553");
  });

  it("equal holdings give HHI 1/n and n effective holdings; zeros are ignored", () => {
    const c = concentration(["25", "25", "25", "25", "0"].map(d))!;
    expect([c.holdings, c.largest.toString(), c.topFive.toString(), c.hhi.toString(), c.effectiveHoldings.toString()]).toEqual([4, "0.25", "1", "0.25", "4"]);
    expect(concentration([d("7")])!.hhi.toString()).toBe("1");
  });

  it("is null with nothing of value and rejects negatives", () => {
    expect(concentration([])).toBeNull();
    expect(concentration([d("0")])).toBeNull();
    expect(() => concentration([d("5"), d("-1")])).toThrow(RangeError);
  });
});
