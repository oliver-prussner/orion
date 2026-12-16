import { describe, expect, it } from "vitest";
import {
  latestAnnualFacts,
  redactUrl,
  summariseDividends,
  summarisePrices,
  summariseFx,
  summariseRbaCsv,
  summariseSplits,
  weekdaysMissing,
} from "./summarise.ts";

// Made-up responses shaped like the providers' documented formats.

describe("weekdaysMissing", () => {
  it("counts weekdays without a bar and ignores weekends", () => {
    // 2026-12-07 is a Monday; 12-12 and 12-13 are a weekend.
    const dates = new Set(["2026-12-07", "2026-12-08", "2026-12-10", "2026-12-11"]);
    expect(weekdaysMissing("2026-12-07", "2026-12-13", dates)).toBe(1);
  });
});

describe("summarisePrices", () => {
  it("reports range, last close and data problems", () => {
    const body = [
      { date: "2026-12-08", open: 10, high: 11, low: 9.5, close: 10.5, adjusted_close: 10.4, volume: 100 },
      { date: "2026-12-07", open: 10, high: 10.2, low: 9.8, close: 10, adjusted_close: 9.9, volume: 100 },
      { date: "2026-12-11", open: 10, high: 9, low: 10, close: 0, adjusted_close: 0, volume: 0 },
    ];
    expect(summarisePrices(body, "2026-12-07", "2026-12-11")).toEqual({
      bars: 3,
      first: "2026-12-07",
      last: "2026-12-11",
      lastClose: "0",
      lastAdjustedClose: "0",
      weekdaysWithoutBar: 2,
      longestGapDays: 3,
      badCloses: 1,
      inconsistentBars: 1,
      duplicateDates: 0,
    });
  });

  it("rejects a response that is not a list of bars", () => {
    expect(() => summarisePrices({ error: "Unauthenticated" }, "2026-12-07", "2026-12-11")).toThrow();
  });
});

describe("summariseDividends and summariseSplits", () => {
  it("keeps provider values as text, sorted by date", () => {
    const body = [
      { date: "2026-09-04", paymentDate: "2026-09-25", value: 0.6, unadjustedValue: 0.6, currency: "USD" },
      { date: "2026-03-06", paymentDate: null, value: "0.5", currency: "AUD" },
    ];
    expect(summariseDividends(body)).toEqual([
      { exDate: "2026-03-06", payDate: null, value: "0.5", unadjustedValue: null, currency: "AUD" },
      { exDate: "2026-09-04", payDate: "2026-09-25", value: "0.6", unadjustedValue: "0.6", currency: "USD" },
    ]);
    expect(summariseSplits([{ date: "2026-06-01", split: "4.000000/1.000000" }])).toEqual([
      { date: "2026-06-01", split: "4.000000/1.000000" },
    ]);
  });
});

describe("latestAnnualFacts", () => {
  it("picks the latest full-year 10-K value per concept and unit", () => {
    const body = {
      entityName: "Example Corp",
      facts: {
        "us-gaap": {
          NetIncomeLoss: {
            units: {
              USD: [
                { end: "2025-09-30", val: 100, fy: 2025, fp: "FY", form: "10-K", filed: "2025-11-01" },
                { end: "2026-09-30", val: 120, fy: 2026, fp: "FY", form: "10-K", filed: "2026-11-01" },
                { end: "2026-12-31", val: 40, fy: 2027, fp: "Q1", form: "10-Q", filed: "2027-02-01" },
              ],
            },
          },
        },
      },
    };
    expect(latestAnnualFacts(body, ["NetIncomeLoss", "Assets"])).toEqual({
      entityName: "Example Corp",
      facts: [
        { concept: "NetIncomeLoss", unit: "USD", value: "120", periodEnd: "2026-09-30", fiscalYear: 2026, form: "10-K", filed: "2026-11-01" },
      ],
    });
  });
});

describe("summariseFx", () => {
  it("reports the series range and last rate", () => {
    const body = { base: "AUD", start_date: "2026-12-07", end_date: "2026-12-08", rates: { "2026-12-08": { USD: 0.66 }, "2026-12-07": { USD: 0.65 } } };
    expect(summariseFx(body, "USD")).toEqual({ base: "AUD", days: 2, first: "2026-12-07", last: "2026-12-08", lastRate: "0.66" });
  });
});

describe("redactUrl", () => {
  it("never leaves the API key in a logged URL", () => {
    expect(redactUrl("https://eodhd.com/api/eod/BHP.AU?fmt=json&api_token=secret123")).toBe(
      "https://eodhd.com/api/eod/BHP.AU?fmt=json&api_token=REDACTED",
    );
  });
});

describe("summariseRbaCsv", () => {
  it("finds the series column and the latest dated value", () => {
    const csv = [
      "F11.1 EXCHANGE RATES,,",
      "Title,A$1=USD,Trade-weighted Index",
      "Series ID,FXRUSD,FXRTWI",
      "12-Dec-2026,0.6450,60.1",
      "15-Dec-2026,0.6442,60.0",
      "",
    ].join("\n");
    expect(summariseRbaCsv(csv, "FXRUSD")).toEqual({ rows: 2, first: "12-Dec-2026", last: "15-Dec-2026", lastRate: "0.6442" });
    expect(() => summariseRbaCsv(csv, "FXRJY")).toThrow();
  });
});
