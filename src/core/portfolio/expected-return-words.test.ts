import { describe, expect, it } from "vitest";
import { toDecimal } from "@/core/finance";
import { expectsText } from "./expected-return-words";

describe("expectsText", () => {
  const text = (expects: string, asks: string | null = "10", suggested = false) => expectsText(toDecimal(expects), asks === null ? null : toDecimal(asks), suggested);

  it("says when the expected return is less than asked for", () => {
    expect(text("0.068")).toBe("The valuation expects about 6.8% a year over 3 years, less than the 10% you ask for");
    expect(text("0.068", "10", true)).toBe("The valuation expects about 6.8% a year over 3 years, less than the 10% Orion suggests asking for");
    expect(text("-0.02")).toBe("The valuation expects a loss of about 2.0% a year over 3 years, less than the 10% you ask for");
  });

  it("only gives the figure when it is enough or nothing is asked for", () => {
    expect(text("0.1")).toBe("The valuation expects about 10.0% a year over 3 years");
    expect(text("0.068", null)).toBe("The valuation expects about 6.8% a year over 3 years");
  });
});
