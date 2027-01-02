import { describe, expect, it } from "vitest";
import { toDecimal } from "@/core/finance";
import { numberInQuote } from "@/core/sources/quotes";

const holds = (quote: string, value: string, unit?: string) => numberInQuote(quote, toDecimal(value), unit);

describe("numberInQuote", () => {
  it("finds a number as printed, whatever its commas and sign", () => {
    expect(holds("Revenue of $1,395.9m", "1395.9", "US$ million")).toBe(true);
    expect(holds("fell (1%)", "-1", "% growth")).toBe(true);
    expect(holds("Revenue of $1,395.9m", "1396", "US$ million")).toBe(false);
  });
  it("reads billions for a unit in millions, both ends of a range", () => {
    expect(holds("revenue of $1.39 billion–$1.44 billion", "1390", "US$ million")).toBe(true);
    expect(holds("revenue of 1.39 to 1.44 billion", "1390", "US$ million")).toBe(true);
    expect(holds("revenue of $1.48b - $1.54b", "1540", "US$ million")).toBe(true);
    expect(holds("a buyback of A$750 million", "0.75", "A$ billion")).toBe(true);
  });
  it("does not rescale without a scale on both sides, or by the wrong one", () => {
    expect(holds("revenue of 1.39", "1390", "US$ million")).toBe(false);
    expect(holds("revenue of $1.39 billion", "1390", "tonnes")).toBe(false);
    expect(holds("revenue of $1.39 billion", "1.39", "US$ million")).toBe(false);
    expect(holds("57 megawatts and 2 mines", "57000000", "units")).toBe(false);
  });
});
