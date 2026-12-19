import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import { closeOn, cohortReturns, periodReturn, pooledReport, pooledReturns, returnReport, returnSample, type PricePoint } from "./return-backtest";

const p = (date: string, close: string): PricePoint => ({ date: plainDate(date), adjClose: toDecimal(close) });
const d = plainDate;

describe("return backtest", () => {
  const rows = [p("2020-11-30", "90"), p("2020-12-31", "100"), p("2021-12-31", "120"), p("2022-12-30", "90")];

  it("takes the close on or just before a date", () => {
    expect(closeOn(rows, d("2020-12-31"))!.toString()).toBe("100");
    // 2023-01-02 is two days after the last close: still that close.
    expect(closeOn(rows, d("2023-01-02"))!.toString()).toBe("90");
    // Too long after the last close (stopped trading): no price.
    expect(closeOn(rows, d("2023-03-31"))).toBeNull();
    expect(closeOn(rows, d("2020-01-31"))).toBeNull();
  });

  it("works out total returns between two dates", () => {
    expect(periodReturn(rows, d("2020-12-31"), d("2021-12-31"))!.toString()).toBe("0.2");
    expect(periodReturn(rows, d("2020-12-31"), d("2022-12-31"))!.toString()).toBe("-0.1");
    expect(periodReturn(rows, d("2020-12-31"), d("2023-12-31"))).toBeNull();
  });

  it("samples the top of the ranking and a fixed spread of the rest, tickers only", () => {
    const ranked = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"];
    const hasTicker = (cik: string) => cik !== "2" && cik !== "7";
    const a = returnSample(ranked, 3, hasTicker, 2, "CY2020");
    expect(a.top).toEqual(["1", "3"]);
    expect(a.rest).toHaveLength(2);
    expect(a.rest.every((c) => Number(c) > 3 && c !== "7")).toBe(true);
    expect(returnSample(ranked, 3, hasTicker, 2, "CY2020")).toEqual(a);
  });

  it("compares a cohort with the market over one and two years", () => {
    const market = [p("2020-12-31", "100"), p("2021-12-31", "110"), p("2022-12-30", "99")];
    const other = [p("2020-12-31", "50"), p("2021-12-31", "50")]; // stopped trading in 2022
    const c = cohortReturns([rows, other], market, d("2020-12-31"), d("2021-12-31"), d("2022-12-31"));
    expect(c.sampled).toBe(2);
    expect(c.oneYear.priced).toBe(2);
    expect(c.oneYear.medianReturn!.toString()).toBe("0.1");
    expect(c.oneYear.beatBenchmark!.toString()).toBe("0.5");
    expect(c.oneYear.benchmarkReturn!.toString()).toBe("0.1");
    expect(c.twoYear.priced).toBe(1);
    expect(c.twoYear.meanReturn!.toString()).toBe("-0.1");
    expect(c.twoYear.beatBenchmark!.toString()).toBe("0");
    expect(returnReport("top tenth", c)).toBe(
      "  top tenth (2 sampled): 1y: 2 priced, median 10.0%, mean 10.0%, beat market 50.0% (market 10.0%); 2y: 1 priced, median -10.0%, mean -10.0%, beat market 0.0% (market -1.0%)",
    );
  });

  it("pools holdings from different years against the market over their own dates", () => {
    const market = [p("2020-12-31", "100"), p("2021-12-31", "110"), p("2022-12-30", "121"), p("2023-12-29", "121")];
    const a = { rows: rows, buy: d("2020-12-31"), oneYear: d("2021-12-31"), twoYear: d("2022-12-31") };
    const b = { rows: [p("2021-12-31", "10"), p("2022-12-30", "10"), p("2023-12-29", "15")], buy: d("2021-12-31"), oneYear: d("2022-12-31"), twoYear: d("2023-12-31") };
    const pooled = pooledReturns([a, b], market);
    // One year: a +20% vs market +10% (+10 pts); b 0% vs +10% (-10 pts).
    expect(pooled.oneYear.priced).toBe(2);
    expect(pooled.oneYear.medianExcess!.toString()).toBe("0");
    expect(pooled.oneYear.beatBenchmark!.toString()).toBe("0.5");
    // Two years: a -10% vs +21% (-31 pts); b +50% vs +10% (+40 pts).
    expect(pooled.twoYear.medianReturn!.toString()).toBe("0.2");
    expect(pooled.twoYear.medianExcess!.toString()).toBe("0.045");
    expect(pooledReport("All years, top tenth", pooled)).toContain("2y: 2 priced, median 20.0%, median vs market 4.5%, beat market 50.0%");
  });
});
