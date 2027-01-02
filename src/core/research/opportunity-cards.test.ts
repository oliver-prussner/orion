import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import type { LatestExpectedReturn } from "@/core/db/repositories/valuations";
import { buyBelowFromExpected, fitWarnings, pickSince, pickSummaries, weeklyPicks, whyPicked, type OpportunityCard } from "./opportunity-cards";

const D = toDecimal;
const card = (ticker: string, score: number, action: OpportunityCard["action"], over: Partial<OpportunityCard> = {}): OpportunityCard => ({
  securityId: ticker,
  ticker,
  name: `${ticker} Ltd`,
  score: D(String(score)),
  capped: false,
  action,
  range: { low: D(String(score - 5)), high: D(String(score + 5)) },
  confidence: "B",
  asOf: "2026-12-19",
  quality: null,
  risk: null,
  reasons: ["Strongest: Expected return; weakest: Catalysts"],
  bearCase: null,
  bearValue: null,
  provenWrong: [],
  followed: "found",
  buyBelow: null,
  price: null,
  exchange: "ASX",
  fitWarnings: [],
  ...over,
});

describe("weekly picks", () => {
  it("keeps cards at or above the cut-off with a buy or special-situation verdict, at most five", () => {
    const cards = [
      card("A", 80, "buy_candidate"),
      card("B", 70, "wait_for_price"),
      card("C", 66, "special_situation"),
      card("D", 65, "buy_candidate"),
      card("E", 64.9, "buy_candidate"),
      card("F", 90, null), // scored before the hard rules: never a pick
    ];
    const { picks, cutoff } = weeklyPicks(cards);
    expect(cutoff).toBe(65);
    expect(picks.map((p) => p.ticker)).toEqual(["A", "C", "D"]);
    expect(weeklyPicks(Array.from({ length: 8 }, (_, i) => card(`P${i}`, 90 - i, "buy_candidate"))).picks).toHaveLength(5);
  });

  it("says nothing clears the bar with an empty list", () => {
    expect(weeklyPicks([card("B", 70, "not_now")]).picks).toEqual([]);
  });
});

describe("why a company is a pick", () => {
  const buyBelow = { price: D(20), currency: "USD" as const, targetReturn: D("0.13"), years: 3 as const };
  const at = (close: number, currency: "USD" | "AUD" = "USD") => whyPicked({ ...card("A", 80, "buy_candidate"), buyBelow, price: { close: D(close), currency, date: plainDate("2026-12-19") } });

  it("says how far the price is below the buy price, when it is and both are in one currency", () => {
    const line = "Strongest: Expected return; weakest: Catalysts.";
    // 1 - 12 / 20 = 40%.
    expect(at(12)).toBe(`The price is 40% below the most Orion would pay. ${line}`);
    expect(at(21)).toBe(line);
    expect(at(12, "AUD")).toBe(line);
    expect(whyPicked(card("A", 80, "buy_candidate"))).toBe(line);
  });
});

describe("buy-below from a stored valuation", () => {
  const expected: LatestExpectedReturn = {
    securityId: "A",
    versionId: "v",
    versionNumber: 1,
    asOf: plainDate("2026-12-01"),
    currency: "AUD",
    price: D(10),
    priceDate: plainDate("2026-12-01"),
    expectedYearlyReturn: { 1: D("0.2"), 3: D("0.1"), 5: D("0.08") },
    downside: null,
    upside: null,
    downsideToUpside: null,
    riskTier: null,
    riskTierReason: null,
  };

  it("works back from the 3-year expected value (hand-worked)", () => {
    // Value at 3 years: 10 x 1.1^3 = 13.31. Target 10% + 3% = 13%: 13.31 / 1.13^3 = 9.2245.
    const b = buyBelowFromExpected(expected, D(10))!;
    expect([b.price.toFixed(4), b.targetReturn.toString(), b.years, b.currency]).toEqual(["9.2245", "0.13", 3, "AUD"]);
  });

  it("needs a required return and a price", () => {
    expect(buyBelowFromExpected(expected, null)).toBeNull();
    expect(buyBelowFromExpected({ ...expected, price: null }, D(10))).toBeNull();
  });
});

describe("portfolio-fit warnings", () => {
  const limits = { maxPositionPercent: D(10), maxSectorPercent: D(30), maxSpeculativePercent: null };
  it("warns at and near the one-holding and sector limits", () => {
    expect(fitWarnings({ heldPercent: D(12), sector: "Materials", sectorPercent: D(31), limits, portfolioEmpty: false })).toEqual([
      "Already 12.0% of your portfolio, at or over your 10% limit for one holding.",
      "Materials is already 31.0% of your portfolio, at or over your 30% sector limit.",
    ]);
    expect(fitWarnings({ heldPercent: D(8), sector: "Energy", sectorPercent: D(24), limits, portfolioEmpty: false })).toEqual([
      "Already 8.0% of your portfolio: room for about 2.0 points before your 10% limit.",
      "Energy is already 24.0% of your portfolio, close to your 30% sector limit.",
    ]);
  });

  it("says when the sector cannot be checked, and stays quiet with nothing held", () => {
    expect(fitWarnings({ heldPercent: D(0), sector: null, sectorPercent: D(0), limits, portfolioEmpty: false })).toEqual(["No sector recorded, so the sector limit is not checked."]);
    expect(fitWarnings({ heldPercent: D(0), sector: null, sectorPercent: D(0), limits, portfolioEmpty: true })).toEqual([]);
  });
});

describe("pick summaries", () => {
  it("compares today's price with the buy-below price", () => {
    const [s] = pickSummaries([
      card("A", 80, "buy_candidate", {
        buyBelow: { price: D("9.2245"), currency: "AUD", targetReturn: D("0.13"), years: 3 },
        price: { close: D(9), currency: "AUD", date: plainDate("2026-12-18") },
        provenWrong: ["Margins: below 20% two years running"],
      }),
    ]);
    expect([s!.buyBelow, s!.price, s!.atOrBelowBuyBelow, s!.provenWrongIf]).toEqual(["9.22 AUD", "9.00 AUD (2026-12-18)", true, "Margins: below 20% two years running"]);
  });
});

describe("pickSince", () => {
  const run = (asOf: string, action: "buy_candidate" | "wait_for_price", score = "70") => ({ asOf, verdict: { score, capped: false, action, reasons: [] } });

  it("gives the first day of the current stretch that clears the bar", () => {
    expect(pickSince([run("2026-12-29", "buy_candidate"), run("2026-12-27", "buy_candidate"), run("2026-12-20", "wait_for_price", "60"), run("2026-12-10", "buy_candidate")], true)).toBe("2026-12-27");
    expect(pickSince([run("2026-12-29", "buy_candidate")], true)).toBe("2026-12-29");
  });

  it("is null when it is not a pick now, or has been one for longer than the runs show", () => {
    expect(pickSince([run("2026-12-29", "wait_for_price"), run("2026-12-27", "buy_candidate")], true)).toBeNull();
    expect(pickSince([run("2026-12-29", "buy_candidate", "64.9")], true)).toBeNull();
    expect(pickSince([run("2026-12-29", "buy_candidate"), run("2026-12-27", "buy_candidate")], false)).toBeNull();
    expect(pickSince([], true)).toBeNull();
  });
});
