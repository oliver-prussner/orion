import { describe, expect, it } from "vitest";
import { plainDate } from "../dates";
import { toDecimal } from "../decimal";
import {
  companyMultiples,
  multipleStatistics,
  quantile,
  ValuationError,
  valueByComparables,
  type ComparablePeer,
  type ComparableTarget,
} from "./index";

// Golden tests: every expected value below was worked by hand (shown in comments).

const d = (values: string[]) => values.map((v) => toDecimal(v));
const s = (value: { toString(): string } | null | undefined) => (value === null || value === undefined ? null : value.toString());

// Target: market cap 20 x 100 = 2000; net claims 300 - 100 = 200; EV 2200.
const target: ComparableTarget = {
  companyId: "T",
  periodEnd: plainDate("2025-12-31"),
  months: 12,
  currency: "USD",
  unit: "1",
  sharesOutstanding: "100",
  debt: "300",
  cash: "100",
  revenue: "1000",
  ebitda: "200",
  ebit: "150",
  netIncome: "100",
  bookEquity: "500",
  freeCashFlow: "80",
  price: "20",
  priceCurrency: "USD",
};

// Peers: 10 shares, no debt or cash, so EV = market cap = price x 10.
const peer = (companyId: string, price: string, figures: Partial<ComparablePeer>): ComparablePeer => ({
  companyId,
  periodEnd: plainDate("2025-12-31"),
  months: 12,
  currency: "USD",
  unit: "1",
  sharesOutstanding: "10",
  debt: "0",
  cash: "0",
  price,
  priceCurrency: "USD",
  ...figures,
});

// P1 cap 100: EV/rev 2, EV/EBITDA 10, EV/EBIT 12.5, P/E 20, P/B 4, P/FCF 25.
const p1 = peer("P1", "10", { revenue: "50", ebitda: "10", ebit: "8", netIncome: "5", bookEquity: "25", freeCashFlow: "4" });
// P2 cap 120: 3, 12, 12, 20, 3, FCF negative.
const p2 = peer("P2", "12", { revenue: "40", ebitda: "10", ebit: "10", netIncome: "6", bookEquity: "40", freeCashFlow: "-2" });
// P3 cap 80: 1, 8, 16, loss, 4, 20.
const p3 = peer("P3", "8", { revenue: "80", ebitda: "10", ebit: "5", netIncome: "-1", bookEquity: "20", freeCashFlow: "4" });

describe("quantile (Excel QUARTILE.INC)", () => {
  it("interpolates between closest ranks", () => {
    // [1,2,3,4]: position 0.25 x 3 = 0.75 -> 1 + 0.75 x 1 = 1.75; median 2.5; 0.75 -> position 2.25 -> 3.25.
    expect(s(quantile(d(["1", "2", "3", "4"]), "0.25"))).toBe("1.75");
    expect(s(quantile(d(["1", "2", "3", "4"]), "0.5"))).toBe("2.5");
    expect(s(quantile(d(["1", "2", "3", "4"]), "0.75"))).toBe("3.25");
    expect(s(quantile(d(["7"]), "0.75"))).toBe("7");
  });

  it("rejects an empty list or a quantile outside 0 to 1", () => {
    expect(() => quantile([], "0.5")).toThrow(ValuationError);
    expect(() => quantile(d(["1"]), "1.5")).toThrow(ValuationError);
  });
});

describe("companyMultiples", () => {
  it("computes EV and equity multiples and says why one is not meaningful", () => {
    const m = companyMultiples(p2, "12");
    expect(s(m.ev_revenue.value)).toBe("3");
    expect(s(m.pb.value)).toBe("3");
    expect(m.p_fcf).toEqual({ value: null, reason: "negative" });
    expect(companyMultiples(peer("X", "10", { revenue: "0" }), "10").ev_revenue).toEqual({ value: null, reason: "zero" });
    expect(companyMultiples(peer("X", "10", {}), "10").pe).toEqual({ value: null, reason: "missing" });
  });

  it("applies the unit to amounts but not to shares or price", () => {
    // Figures in millions: cap 10 x 10,000,000 = 100,000,000; EV + (20 - 20) m; revenue 50 m -> EV/rev 2.
    const m = companyMultiples(
      peer("M", "10", { unit: "1000000", sharesOutstanding: "10000000", debt: "20", cash: "20", revenue: "50" }),
      "10",
    );
    expect(s(m.ev_revenue.value)).toBe("2");
  });

  it("includes net debt in EV", () => {
    // Target: EV 2200 / EBITDA 200 = 11; P/E 2000 / 100 = 20.
    const m = companyMultiples(target, "20");
    expect(s(m.ev_ebitda.value)).toBe("11");
    expect(s(m.pe.value)).toBe("20");
  });
});

describe("multipleStatistics", () => {
  it("drops outliers beyond Tukey's fences once there are five values", () => {
    // [10,11,12,13,50]: Q1 11, Q3 13, IQR 2, fences 8 and 16 -> 50 is an outlier.
    // Kept [10,11,12,13]: Q1 10.75, median 11.5, Q3 12.25.
    const values = ["10", "11", "12", "13", "50"].map((v, i) => ({ companyId: `C${i}`, value: toDecimal(v), reason: null }));
    const stats = multipleStatistics("ev_ebitda", values);
    expect(stats.outliers.map((o) => [o.companyId, s(o.value), s(o.lowerFence), s(o.upperFence)])).toEqual([["C4", "50", "8", "16"]]);
    expect([s(stats.lowerQuartile), s(stats.median), s(stats.upperQuartile), stats.count]).toEqual(["10.75", "11.5", "12.25", 4]);
  });

  it("does not look for outliers with fewer than five values", () => {
    const values = ["10", "11", "50"].map((v, i) => ({ companyId: `C${i}`, value: toDecimal(v), reason: null }));
    expect(multipleStatistics("pe", values).outliers).toEqual([]);
    expect(s(multipleStatistics("pe", values).median)).toBe("11");
  });

  it("gives no range with fewer than three values", () => {
    const stats = multipleStatistics("pe", [
      { companyId: "A", value: toDecimal("20"), reason: null },
      { companyId: "B", value: toDecimal("20"), reason: null },
      { companyId: "C", value: null, reason: "negative" },
    ]);
    expect(stats.median).toBeNull();
    expect(stats.insufficientReason).toBe("Only 2 peer values; at least 3 are needed.");
  });
});

describe("valueByComparables", () => {
  const excludedGap = peer("P4", "10", { periodEnd: plainDate("2025-06-30"), revenue: "1" });
  const excludedHalf = peer("P5", "10", { months: 6, revenue: "1" });
  const excludedCurrency = peer("P6", "10", { priceCurrency: "AUD", revenue: "1" });
  const result = valueByComparables(target, [p1, p2, p3, excludedGap, excludedHalf, excludedCurrency]);
  const implied = (m: string) => {
    const row = result.implied.find((i) => i.multiple === m)!;
    return [s(row.low), s(row.mid), s(row.high)];
  };

  it("excludes peers whose periods or currencies do not match, with the reason", () => {
    expect(result.includedPeers).toEqual(["P1", "P2", "P3"]);
    expect(result.excludedPeers).toEqual([
      { companyId: "P4", reason: { kind: "fiscal-year-end-gap", months: 6 } },
      { companyId: "P5", reason: { kind: "not-12-months", months: 6 } },
      { companyId: "P6", reason: { kind: "price-currency-differs", priceCurrency: "AUD", reportingCurrency: "USD" } },
    ]);
  });

  it("implies a value per share at the quartiles of each multiple", () => {
    // EV/rev [1,2,3]: 1.5, 2, 2.5 x 1000 = 1500, 2000, 2500 EV; less 200 net debt; / 100 shares.
    expect(implied("ev_revenue")).toEqual(["13", "18", "23"]);
    // EV/EBITDA [8,10,12]: 9, 10, 11 x 200 = 1800, 2000, 2200 -> 16, 18, 20.
    expect(implied("ev_ebitda")).toEqual(["16", "18", "20"]);
    // EV/EBIT [12,12.5,16]: Q1 12.25, median 12.5, Q3 14.25 x 150 = 1837.5, 1875, 2137.5 -> 16.375, 16.75, 19.375.
    expect(implied("ev_ebit")).toEqual(["16.375", "16.75", "19.375"]);
    // P/B [3,4,4]: 3.5, 4, 4 x 500 = 1750, 2000, 2000 equity -> 17.5, 20, 20.
    expect(implied("pb")).toEqual(["17.5", "20", "20"]);
  });

  it("leaves a multiple out when too few peers have a meaningful value", () => {
    // P/E: P3 has a loss, so two values; P/FCF: P2's FCF is negative, so two values.
    for (const m of ["pe", "p_fcf"]) {
      const row = result.implied.find((i) => i.multiple === m)!;
      expect(row.mid).toBeNull();
      expect(row.reason).toBe("Only 2 peer values; at least 3 are needed.");
    }
  });

  it("gives the range across usable multiples", () => {
    // Lows 13, 16, 16.375, 17.5 -> 13. Mids sorted 16.75, 18, 18, 20 -> median 18. Highs 23, 20, 19.375, 20 -> 23.
    expect(result.range && [s(result.range.low), s(result.range.mid), s(result.range.high), result.range.multiplesUsed]).toEqual(["13", "18", "23", 4]);
  });

  it("shows the target's own multiple against the peer median", () => {
    // EV/rev 2.2 vs 2 -> +10%; EV/EBITDA 11 vs 10 -> +10%; P/B 4 vs 4 -> 0; P/E has no median.
    const row = (m: string) => result.implied.find((i) => i.multiple === m)!;
    expect([s(row("ev_revenue").targetMultiple), s(row("ev_revenue").premiumToMedian)]).toEqual(["2.2", "0.1"]);
    expect(s(row("ev_ebitda").premiumToMedian)).toBe("0.1");
    expect(s(row("pb").premiumToMedian)).toBe("0");
    expect([s(row("pe").targetMultiple), row("pe").premiumToMedian]).toEqual(["20", null]);
  });

  it("does not apply a multiple to a target figure that is negative", () => {
    const lossMaker = { ...target, ebit: "-10" };
    const row = valueByComparables(lossMaker, [p1, p2, p3]).implied.find((i) => i.multiple === "ev_ebit")!;
    expect(row.mid).toBeNull();
    expect(row.reason).toBe("Not meaningful: the target's figure is negative.");
  });

  it("returns no range when no multiple is usable", () => {
    expect(valueByComparables(target, [p1, p2]).range).toBeNull();
  });

  it("rejects bad inputs", () => {
    expect(() => valueByComparables(target, [p1, { ...p1 }])).toThrow(ValuationError);
    expect(() => valueByComparables(target, [{ ...p1, companyId: "T" }])).toThrow(ValuationError);
    expect(() => valueByComparables({ ...target, months: 6 }, [p1])).toThrow(ValuationError);
    expect(() => valueByComparables(target, [{ ...p1, sharesOutstanding: "0" }])).toThrow(ValuationError);
    expect(() => valueByComparables(target, [{ ...p1, price: "0" }])).toThrow(ValuationError);
  });
});
