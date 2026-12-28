import { expect, it } from "vitest";
import { toDecimal as d } from "./decimal";
import { groupDigits, signedDollars, signedPercent } from "./display";

it("writes figures for the screen", () => {
  expect(groupDigits(d("1234567.891"), 2)).toBe("1,234,567.89");
  expect(groupDigits(d("-1234"), 0)).toBe("-1,234");
  expect([signedPercent(d("0.1234")), signedPercent(d("-0.0149")), signedPercent(d(0)), signedPercent(d("0.5"), 0)]).toEqual(["+12.3%", "\u22121.5%", "0.0%", "+50%"]);
  expect([signedDollars(d("6404.4")), signedDollars(d("-467")), signedDollars(d("0.2"))]).toEqual(["+$6,404", "\u2212$467", "$0"]);
});
