import { describe, expect, it } from "vitest";
import { classifiedAllocation, NOT_CLASSIFIED } from "./classification";
import { toDecimal } from "./decimal";

const d = toDecimal;

describe("classifiedAllocation", () => {
  it("splits holdings by weight and compares with targets (hand-worked)", () => {
    // Miner A$6,000: 60% gold, 40% copper. ETF A$3,000: no split. Gold explorer A$1,000: 100% gold.
    // Gold 3,600 + 1,000 = 4,600 (46%); copper 2,400 (24%); not classified 3,000 (30%); total 10,000.
    const rows = classifiedAllocation(
      [
        { securityId: "miner", value: d("6000") },
        { securityId: "etf", value: d("3000") },
        { securityId: "explorer", value: d("1000") },
      ],
      new Map([
        ["miner", [{ category: "Gold", weight: d("0.6") }, { category: "Copper", weight: d("0.4") }]],
        ["explorer", [{ category: "Gold", weight: d("1") }]],
      ]),
      [
        { name: "Gold", target: d("0.3") },
        { name: "Copper", target: d("0.3") },
        { name: "Lithium", target: d("0.1") },
      ],
    );
    expect(rows.map((r) => [r.key, r.value.toString(), r.weight.toString(), r.gap?.toString() ?? null])).toEqual([
      ["Gold", "4600", "0.46", "0.16"],
      ["Copper", "2400", "0.24", "-0.06"],
      ["Lithium", "0", "0", "-0.1"],
      [NOT_CLASSIFIED, "3000", "0.3", null],
    ]);
  });

  it("refuses weights over 100% and unknown categories", () => {
    const h = [{ securityId: "a", value: d("1") }];
    const cats = [{ name: "Gold", target: null }];
    expect(() => classifiedAllocation(h, new Map([["a", [{ category: "Gold", weight: d("0.7") }, { category: "Gold", weight: d("0.4") }]]]), cats)).toThrow(/more than 100%/);
    expect(() => classifiedAllocation(h, new Map([["a", [{ category: "Silver", weight: d("1") }]]]), cats)).toThrow(/Unknown category/);
  });
});
