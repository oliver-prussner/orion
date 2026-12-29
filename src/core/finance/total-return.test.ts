import { describe, expect, it } from "vitest";
import { plainDate as d } from "./dates";
import { toDecimal as D } from "./decimal";
import { totalReturnSeries } from "./total-return";

// Made-up fund.
const closes = [
  { date: d("2026-03-30"), value: D(100) },
  { date: d("2026-04-02"), value: D(98) },
  { date: d("2026-04-07"), value: D("49.5") },
];
const values = (...args: Parameters<typeof totalReturnSeries>) => totalReturnSeries(...args).map((v) => v.value.toDecimalPlaces(4).toString());

describe("totalReturnSeries", () => {
  it("puts dividends back in at the ex-date's close and follows splits (hand-worked)", () => {
    // A dividend of 2 with no close that day buys 2/98 more at the next close: 98 x (1 + 2/98) = 100.
    // Then a two for one split: 49.5 x 2 x 100/98 = 101.0204.
    expect(values(closes, [{ exDate: d("2026-04-07"), from: 1, to: 2 }], [{ exDate: d("2026-04-01"), amount: 2 }])).toEqual(["100", "100", "101.0204"]);
  });

  it("pays a dividend on the shares held after a split on the same day", () => {
    // 49.5 x 2 x (1 + 0.5 / 49.5) = 100.
    expect(values(closes, [{ exDate: d("2026-04-07"), from: 1, to: 2 }], [{ exDate: d("2026-04-07"), amount: "0.5" }]).at(-1)).toBe("100");
  });

  it("leaves out dividends on or before the first close and after the last", () => {
    const outside = ["2026-03-30", "2026-04-08"].map((x) => ({ exDate: d(x), amount: 5 }));
    expect(values(closes, [], outside)).toEqual(["100", "98", "49.5"]);
    expect(totalReturnSeries([], [], outside)).toEqual([]);
  });
});
