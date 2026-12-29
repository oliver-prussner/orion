import { describe, expect, it } from "vitest";
import { toDecimal as d } from "./decimal";
import { shareCountScale } from "./share-count-scale";

describe("shareCountScale", () => {
  it("finds counts filed in thousands and millions", () => {
    // 163.055m profit at 2.03 a share is 80.3m shares; 8,563m at 11.95 is 716.6m.
    expect(shareCountScale(d("80308"), d("163055000"), d("2.03"))).toBe(1000);
    expect(shareCountScale(d("716.6"), d("8563000000"), d("11.95"))).toBe(1000000);
    // A loss: -784.955m at -6.54 a share is 120.0m shares.
    expect(shareCountScale(d("120103"), d("-784955000"), d("-6.54"))).toBe(1000);
  });
  it("leaves right counts and those it cannot check", () => {
    expect(shareCountScale(d("80308000"), d("163055000"), d("2.03"))).toBe(1);
    // Few shares, truly: 501m profit at 519.65 a share is 964,000 shares.
    expect(shareCountScale(d("964113"), d("501000000"), d("519.65"))).toBe(1);
    expect(shareCountScale(d("80308"), d("163055000"), undefined)).toBe(1);
    expect(shareCountScale(d("80308"), undefined, d("2.03"))).toBe(1);
    expect(shareCountScale(d("80308"), d("0"), d("0"))).toBe(1);
    // Profit and earnings per share of opposite sign say nothing.
    expect(shareCountScale(d("80308"), d("-163055000"), d("2.03"))).toBe(1);
    // A 60-fold gap is no unit slip.
    expect(shareCountScale(d("1000000"), d("120000000"), d("2"))).toBe(1);
  });
});
