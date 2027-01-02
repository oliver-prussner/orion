import { describe, expect, it } from "vitest";
import { plainDate } from "./dates";
import { toDecimal } from "./decimal";
import { judgeTrade, summariseTrades, type PriceRecord, type TradeResult } from "./trade-results";

// Made-up prices.
const closes = (rows: readonly (readonly [string, string])[]) => rows.map(([date, value]) => ({ date: plainDate(date), value: toDecimal(value) }));
const record = (rows: readonly (readonly [string, string])[], more: Partial<PriceRecord> = {}): PriceRecord => ({ closes: closes(rows), splits: [], dividends: [], ...more });
const index = record([["2026-06-01", "100"], ["2026-09-01", "110"]]);
const buy = { side: "buy" as const, date: plainDate("2026-06-01"), perShare: toDecimal("10"), money: toDecimal("1000") };
const base = { trade: buy, today: plainDate("2026-09-02"), index, withDividends: true, rate: () => toDecimal(1) };
const figures = (r: TradeResult) => (r.status === "measured" ? [r.shares.toFixed(4), r.index.toFixed(4), r.ahead.toFixed(2)] : r.why);

describe("judgeTrade", () => {
  it("measures from the trade's own price, not that day's close", () => {
    // 10 to 12 is 20%, the index 10%: 1,000 x 10% = 100 ahead. The close of 11 on the day plays no part.
    expect(figures(judgeTrade({ ...base, shares: record([["2026-06-01", "11"], ["2026-09-01", "12"]]) }))).toEqual(["0.2000", "0.1000", "100.00"]);
  });
  it("counts a sale as good when the shares then lagged the index", () => {
    expect(figures(judgeTrade({ ...base, trade: { ...buy, side: "sell" }, shares: record([["2026-09-01", "9"]]) }))).toEqual(["-0.1000", "0.1000", "200.00"]);
  });
  it("counts splits and puts dividends back in on both sides, or on neither", () => {
    const shares = record([["2026-07-01", "5"], ["2026-09-01", "6"]], {
      splits: [{ exDate: plainDate("2026-07-01"), from: 1, to: 2 }],
      dividends: [{ exDate: plainDate("2026-07-01"), amount: "0.5" }],
    });
    const fund = record([["2026-06-01", "100"], ["2026-07-01", "100"], ["2026-09-01", "110"]], { dividends: [{ exDate: plainDate("2026-07-01"), amount: "2" }] });
    // Two shares at 6, and 0.50 a share bought 10% more: 13.2 on 10. Fund: 110 x 1.02 on 100.
    expect(figures(judgeTrade({ ...base, shares, index: fund }))).toEqual(["0.3200", "0.1220", "198.00"]);
    expect(figures(judgeTrade({ ...base, shares, index: fund, withDividends: false }))).toEqual(["0.2000", "0.1000", "100.00"]);
  });
  it("counts what the exchange rate did", () => {
    // 10% up in its own currency, which bought 1.5 then and 1.2 now: 1.1 x 0.8 - 1 = -12%.
    const rate = (d: string) => toDecimal(d < "2026-08-01" ? "1.5" : "1.2");
    expect(figures(judgeTrade({ ...base, rate, shares: record([["2026-09-01", "11"]]) }))).toEqual(["-0.1200", "0.1000", "-220.00"]);
    expect(figures(judgeTrade({ ...base, rate: () => null, shares: record([["2026-09-01", "11"]]) }))).toBe("no_rate");
  });
  it("ends both sides on the newest day the index has", () => {
    const shares = record([["2026-09-01", "12"], ["2026-09-04", "20"]]);
    const r = judgeTrade({ ...base, today: plainDate("2026-09-05"), shares });
    expect(r.status === "measured" && r.to).toBe("2026-09-01");
    expect(figures(r)[0]).toBe("0.2000");
  });
  it("says why a trade can't be measured", () => {
    const shares = record([["2026-09-01", "12"]]);
    expect(figures(judgeTrade({ ...base, trade: { ...buy, date: plainDate("2025-06-01") }, shares }))).toBe("no_index_price");
    expect(figures(judgeTrade({ ...base, shares: record([]) }))).toBe("no_price");
    expect(figures(judgeTrade({ ...base, today: plainDate("2026-12-01"), shares }))).toBe("no_price");
    expect(figures(judgeTrade({ ...base, trade: { ...buy, date: plainDate("2026-09-01") }, shares }))).toBe("too_new");
  });
});

describe("summariseTrades", () => {
  it("adds up only what was measured", () => {
    const one = judgeTrade({ ...base, shares: record([["2026-09-01", "12"]]) });
    const two = judgeTrade({ ...base, shares: record([["2026-09-01", "10"]]) });
    const s = summariseTrades([one, two, { status: "not_measured", why: "no_price" }]);
    expect([s.judged, s.better, s.ahead.toFixed(2)]).toEqual([2, 1, "0.00"]);
  });
});
