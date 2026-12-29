import { expect, it } from "vitest";
import { toDecimal as d } from "./decimal";
import { groupDigits, exactPriceText, priceText, signedDollars, signedPercent } from "./display";

it("writes figures for the screen", () => {
  expect(groupDigits(d("1234567.891"), 2)).toBe("1,234,567.89");
  expect(groupDigits(d("-1234"), 0)).toBe("-1,234");
  expect([signedPercent(d("0.1234")), signedPercent(d("-0.0149")), signedPercent(d(0)), signedPercent(d("0.5"), 0)]).toEqual(["+12.3%", "\u22121.5%", "0.0%", "+50%"]);
  expect([signedPercent(d("-0.0001")), signedPercent(d("0.004"), 0), signedPercent(d("37.46"), 0)]).toEqual(["0.0%", "0%", "+3,746%"]);
  expect([signedDollars(d("6404.4")), signedDollars(d("-467")), signedDollars(d("0.2"))]).toEqual(["+$6,404", "\u2212$467", "$0"]);
  expect([priceText(d("15.9"), "AUD"), priceText(d("1407.2"), "USD"), priceText(d("3.1"), "GBP")]).toEqual(["$15.90", "US$1,407.20", "GBP 3.10"]);
  expect([priceText(d("-6.258"), "AUD"), priceText(d("-0.001"), "USD")]).toEqual(["\u2212$6.26", "US$0.00"]);
  expect([exactPriceText(d("0.045"), "AUD"), exactPriceText(d("10.5"), "AUD"), exactPriceText(d("17.309091"), "USD")]).toEqual(["$0.045", "$10.50", "US$17.3091"]);
});
