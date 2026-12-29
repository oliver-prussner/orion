import { describe, expect, it } from "vitest";
import { plainDate as d, toDecimal } from "@/core/finance";
import {
  directorBuyingSignal,
  directorSellingSignal,
  guidanceBeatenSignal,
  guidanceRaisedSignal,
  largeContractSignal,
  insiderBuyingSignal,
  priceBelowBearCaseSignal,
  redFlagSignal,
  receiptsAcceleratingSignal,
  resultsReactionSignal,
  shortInterestSignal,
  substantialHolderSignal,
  type QuarterReceipts,
} from "./signals";

// All figures are made up.

describe("directorBuyingSignal", () => {
  const buy = (director: string, on: string, value: string, onMarket = true) => ({ director, disclosedOn: d(on), onMarket, side: "buy" as const, valueAud: value });

  it("fires when two directors buy on market within 30 days, dated by the notice that completed the cluster", () => {
    const s = directorBuyingSignal([buy("A Smith", "2026-11-25", "20000"), buy("A Smith", "2026-11-28", "5000"), buy("B Jones", "2026-12-10", "30000")], d("2026-12-19"));
    expect(s?.kind).toBe("director_buying");
    expect(s?.firstAvailableOn).toBe("2026-12-10");
    expect(s?.summary).toBe("2 directors bought shares on market within 30 days (A$ 55,000 in total)");
    expect(s?.card.what_happened).toMatchObject({ status: "answered", category: "company_reported" });
  });

  it("fires on one on-market buy of A$100,000 or more", () => {
    const s = directorBuyingSignal([buy("A Smith", "2026-12-01", "100000")], d("2026-12-19"));
    expect(s?.summary).toBe("A director bought A$ 100,000 of shares on market");
    expect(s?.firstAvailableOn).toBe("2026-12-01");
  });

  it("ignores off-market buys, sells, one small buy and buys outside the 30 days", () => {
    expect(directorBuyingSignal([buy("A Smith", "2026-12-01", "99999")], d("2026-12-19"))).toBeNull();
    expect(directorBuyingSignal([buy("A Smith", "2026-12-01", "50000"), buy("B Jones", "2026-12-02", "50000", false)], d("2026-12-19"))).toBeNull();
    expect(directorBuyingSignal([buy("A Smith", "2026-11-19", "50000"), buy("B Jones", "2026-12-02", "50000")], d("2026-12-19"))).toBeNull();
    expect(directorBuyingSignal([{ ...buy("A Smith", "2026-12-01", "500000"), side: "sell" }], d("2026-12-19"))).toBeNull();
  });
});

describe("directorSellingSignal", () => {
  const sale = (director: string, on: string, valueAud: string | null) => ({ director, disclosedOn: d(on), valueAud });
  const asOf = d("2026-12-19");

  it("warns when one director sells A$1m or more, dated by the notice that reached it", () => {
    const s = directorSellingSignal([sale("A Smith", "2026-12-01", "600000"), sale("A Smith", "2026-12-08", "400000")], asOf);
    expect(s).toMatchObject({ kind: "director_selling", direction: "warning", firstAvailableOn: "2026-12-08", summary: "A director sold shares on market within 30 days (A$ 1,000,000)" });
  });

  it("warns when several sell, including when a value is not stated", () => {
    expect(directorSellingSignal([sale("A Smith", "2026-12-01", "60000"), sale("B Jones", "2026-12-08", "40000")], asOf)?.summary).toBe("2 directors sold shares on market within 30 days (A$ 100,000 in total)");
    expect(directorSellingSignal([sale("A Smith", "2026-12-01", "60000"), sale("B Jones", "2026-12-08", null)], asOf)?.summary).toBe("2 directors sold shares on market within 30 days (at least A$ 60,000 in total)");
    expect(directorSellingSignal([sale("A Smith", "2026-12-01", null), sale("B Jones", "2026-12-08", null)], asOf)?.summary).toContain("value not stated plainly");
  });

  it("ignores small sales, one unstated sale and sales outside the 30 days", () => {
    expect(directorSellingSignal([sale("A Smith", "2026-12-01", "999999")], asOf)).toBeNull();
    expect(directorSellingSignal([sale("A Smith", "2026-12-01", "50000"), sale("B Jones", "2026-12-08", "49999")], asOf)).toBeNull();
    expect(directorSellingSignal([sale("A Smith", "2026-12-01", null)], asOf)).toBeNull();
    expect(directorSellingSignal([sale("A Smith", "2026-11-19", "5000000")], asOf)).toBeNull();
  });
});

describe("largeContractSignal", () => {
  const base = { announcedOn: d("2026-12-05"), description: "Made-up supply deal", currency: "AUD", lastYearRevenue: "40000000", revenueCurrency: "AUD", revenuePeriod: "FY2026" };

  it("fires at exactly a tenth of revenue", () => {
    const s = largeContractSignal({ ...base, value: "4000000" });
    expect(s?.summary).toBe("Made-up supply deal: worth AUD 4,000,000, 10% of FY2026 revenue");
  });

  it("does not fire below a tenth and refuses mixed currencies", () => {
    expect(largeContractSignal({ ...base, value: "3999999" })).toBeNull();
    expect(() => largeContractSignal({ ...base, value: "9000000", currency: "USD" })).toThrow(/convert first/);
  });
});

describe("receiptsAcceleratingSignal", () => {
  const q = (period: string, end: string, receipts: string): QuarterReceipts => ({ period, quarterEnd: d(end), reportedOn: d(end), receipts, currency: "AUD" });
  const series = [
    q("Q1 FY2026", "2025-09-30", "10"),
    q("Q2 FY2026", "2025-12-31", "12"),
    q("Q3 FY2026", "2026-03-31", "11"),
    q("Q4 FY2026", "2026-06-30", "13"),
    q("Q1 FY2027", "2026-09-30", "14"), // > 13 and > 10
    q("Q2 FY2027", "2026-12-31", "15"), // > 14 and > 12
  ];

  it("fires when the last two quarters beat the prior quarter and the prior year; growth is on the same quarter last year", () => {
    const s = receiptsAcceleratingSignal(series);
    expect(s?.kind).toBe("receipts_accelerating");
    // 15 / 12 - 1 = 25%
    expect(s?.summary).toContain("Q2 FY2027 AUD 15, up 25% on Q2 FY2026");
    expect(s?.firstAvailableOn).toBe("2026-12-31");
  });

  it("needs both quarters, six quarters of history and no gaps", () => {
    expect(receiptsAcceleratingSignal(series.map((x, i) => (i === 4 ? { ...x, receipts: "13" } : x)))).toBeNull();
    expect(receiptsAcceleratingSignal(series.slice(1))).toBeNull();
    expect(receiptsAcceleratingSignal([...series.slice(0, 2), ...series.slice(3), q("Q3 FY2027", "2027-03-31", "16")])).toBeNull();
  });
});

describe("guidance", () => {
  it("raised when the midpoint moves up", () => {
    const s = guidanceRaisedSignal({ metric: "EBITDA", period: "FY2027", currency: "AUD", previous: { low: "100", high: "120" }, revised: { low: "110", high: "120" }, announcedOn: d("2026-12-01") });
    // midpoints 110 -> 115 = +4.5%
    expect(s?.card.financial_impact).toMatchObject({ text: "Midpoint up 4.5%." });
    expect(guidanceRaisedSignal({ metric: "EBITDA", period: "FY2027", currency: "AUD", previous: { low: "100", high: "120" }, revised: { low: "90", high: "130" }, announcedOn: d("2026-12-01") })).toBeNull();
  });

  it("beaten only above the top of the range", () => {
    const s = guidanceBeatenSignal({ metric: "revenue", period: "FY2026", currency: "AUD", guidance: { low: "90", high: "100" }, actual: "108", reportedOn: d("2026-08-20") });
    expect(s?.summary).toBe("FY2026 revenue of AUD 108 beat the top of guidance (AUD 100) by 8%");
    expect(guidanceBeatenSignal({ metric: "revenue", period: "FY2026", currency: "AUD", guidance: { low: "90", high: "100" }, actual: "100", reportedOn: d("2026-08-20") })).toBeNull();
  });
});

describe("substantialHolderSignal", () => {
  it("fires on crossing 5% and on adding a point, not on smaller moves or sells", () => {
    expect(substantialHolderSignal({ holder: "Made-up Fund", noticeOn: d("2026-12-02"), beforePercent: "0", afterPercent: "5.0" })?.summary).toBe("Made-up Fund became a substantial holder with 5%");
    expect(substantialHolderSignal({ holder: "Made-up Fund", noticeOn: d("2026-12-02"), beforePercent: "6.2", afterPercent: "7.2" })?.summary).toBe("Made-up Fund raised its holding from 6.2% to 7.2%");
    expect(substantialHolderSignal({ holder: "Made-up Fund", noticeOn: d("2026-12-02"), beforePercent: "6.2", afterPercent: "7.1" })).toBeNull();
    expect(substantialHolderSignal({ holder: "Made-up Fund", noticeOn: d("2026-12-02"), beforePercent: "8", afterPercent: "6" })).toBeNull();
  });
});

describe("shortInterestSignal", () => {
  const p = (on: string, percent: string) => ({ on: d(on), percent, publishedOn: d(on) });

  it("falling: a third below a peak above 5% within 90 days", () => {
    const s = shortInterestSignal([p("2026-10-01", "9"), p("2026-11-01", "7.5"), p("2026-12-15", "6")]);
    expect(s).toMatchObject({ kind: "short_interest_falling", direction: "opportunity", summary: "Short interest fell to 6% from 9% on 2026-10-01" });
    expect(shortInterestSignal([p("2026-10-01", "9"), p("2026-12-15", "6.1")])).toBeNull();
    // Peak older than 90 days does not count.
    expect(shortInterestSignal([p("2026-09-01", "9"), p("2026-12-15", "5.5")])).toBeNull();
  });

  it("rising: at or above 5% and up half on the 30-day low, a warning", () => {
    const s = shortInterestSignal([p("2026-11-20", "3.4"), p("2026-12-01", "4"), p("2026-12-15", "5.1")]);
    expect(s).toMatchObject({ kind: "short_interest_rising", direction: "warning" });
    expect(shortInterestSignal([p("2026-12-01", "4"), p("2026-12-15", "5.9")])).toBeNull();
  });
});

describe("priceBelowBearCaseSignal", () => {
  const base = { priceOn: d("2026-12-18"), bearValue: "10", currency: "AUD", valuationLabel: "valuation version 3", qualityScore: null };

  it("fires below the bear value and says the quality check is missing until scores exist", () => {
    const s = priceBelowBearCaseSignal({ ...base, price: "8.5" });
    expect(s?.summary).toBe("Price AUD 8.50 on 2026-12-18 is 15% below the bear-case value of AUD 10.00. No quality score yet, so the quality check (65 or more) has not been applied.");
    expect(s?.card.priced_in).toMatchObject({ category: "analytical_inference" });
  });

  it("needs quality 65 or more once a score exists, and the price strictly below", () => {
    expect(priceBelowBearCaseSignal({ ...base, price: "8.5", qualityScore: 64 })).toBeNull();
    expect(priceBelowBearCaseSignal({ ...base, price: "8.5", qualityScore: 65 })?.summary).toContain("Quality score 65.");
    expect(priceBelowBearCaseSignal({ ...base, price: "10" })).toBeNull();
  });
});

describe("insiderBuyingSignal", () => {
  const buy = (owner: string, on: string, valueUsd: string) => ({ owner, role: "director", filedOn: d(on), valueUsd });

  it("fires when two insiders bought within 30 days, dated to the filing that completed it", () => {
    const s = insiderBuyingSignal([buy("Made-up B", "2026-12-10", "30000"), buy("Made-up A", "2026-12-01", "20000")], d("2026-12-20"));
    expect(s).toMatchObject({ kind: "insider_buying", direction: "opportunity", firstAvailableOn: "2026-12-10", summary: "2 directors or officers bought shares on market within 30 days (US$ 50,000 in total)" });
  });

  it("fires on one large buy, but not on small buys by one person or old ones", () => {
    expect(insiderBuyingSignal([buy("Made-up A", "2026-12-01", "100000")], d("2026-12-20"))?.summary).toBe("Made-up A (director) bought US$ 100,000 of shares on market");
    expect(insiderBuyingSignal([buy("Made-up A", "2026-12-01", "40000"), buy("Made-up A", "2026-12-02", "40000")], d("2026-12-20"))).toBeNull();
    expect(insiderBuyingSignal([buy("Made-up A", "2026-11-20", "40000"), buy("Made-up B", "2026-12-19", "40000")], d("2026-12-20"))).toBeNull();
  });
});

describe("redFlagSignal", () => {
  it("is a warning dated to the filing, quoting its title", () => {
    expect(redFlagSignal("late_report", { title: "NT 10-K: made-up", releasedOn: d("2026-12-18") })).toMatchObject({
      kind: "late_report",
      direction: "warning",
      firstAvailableOn: "2026-12-18",
      summary: 'Said a financial report will be late ("NT 10-K: made-up")',
    });
    expect(redFlagSignal("restatement", { title: "x", releasedOn: d("2026-12-18") }).kind).toBe("figures_unreliable");
  });
});

describe("resultsReactionSignal", () => {
  // Made-up prices: 20 quiet days, then the notice on 2 November.
  const quiet = Array.from({ length: 20 }, (_, i) => ({ date: d(`2026-10-${String(i + 12).padStart(2, "0")}`), close: toDecimal("10.00"), volume: toDecimal("1000") }));
  const day = (date: string, close: string, volume: string) => ({ date: d(date), close: toDecimal(close), volume: toDecimal(volume) });
  const notice = { title: "Made-up results", releasedOn: d("2026-11-02") };

  it("fires on a big move the day after an after-hours notice, up or down", () => {
    const up = resultsReactionSignal(notice, [...quiet, day("2026-11-02", "10.10", "1100"), day("2026-11-03", "11.11", "4000")], "USD");
    expect(up).toMatchObject({ reactedOn: "2026-11-03", signal: { kind: "results_reaction", direction: "opportunity", firstAvailableOn: "2026-11-03" } });
    expect(up!.signal.summary).toContain("rose 10% on 2026-11-03");
    const down = resultsReactionSignal(notice, [...quiet, day("2026-11-02", "8.00", "4000"), day("2026-11-03", "8.10", "3000")], "USD");
    expect(down).toMatchObject({ reactedOn: "2026-11-02", signal: { direction: "warning" } });
    expect(down!.signal.summary).toContain("fell 20% on 2026-11-02");
  });

  it("stays quiet on a small move, ordinary trading, an unrecorded split, or before the next close is in", () => {
    const at = (close: string, volume: string) => resultsReactionSignal(notice, [...quiet, day("2026-11-02", "10.00", "1000"), day("2026-11-03", close, volume)], "USD");
    expect(at("10.79", "4000")).toBeNull();
    expect(at("10.80", "1900")).toBeNull();
    expect(at("10.80", "2000")).not.toBeNull();
    // Ten for one: ten times the shares, the same money.
    expect(at("1.00", "10000")).toBeNull();
    expect(resultsReactionSignal(notice, [...quiet, day("2026-11-02", "12.00", "9000")], "USD")).toBeNull();
    expect(resultsReactionSignal(notice, [], "USD")).toBeNull();
  });

  it("ignores a move measured across a long gap in the prices", () => {
    expect(resultsReactionSignal(notice, [...quiet, day("2026-11-20", "15.00", "9000")], "USD")).toBeNull();
  });
});
