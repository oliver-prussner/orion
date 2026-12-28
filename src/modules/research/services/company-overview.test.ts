import { describe, expect, it } from "vitest";
import { toDecimal } from "@/core/finance";
import { opening, priceWords } from "./company-overview";

const d = (v: string) => toDecimal(v);
const cases = { low: d("6"), base: d("17"), high: d("27") };

describe("priceWords", () => {
  it("says how far the price must fall to the buy price", () => {
    // 16 to 12 is a fall of 4 / 16 = 25%.
    expect(priceWords(d("16"), cases, d("12"))).toBe("Close to what it looks worth. It would need to fall 25% to reach your buy price.");
    expect(priceWords(d("16"), cases, d("15.95"))).toContain("fall less than 1%");
  });

  it("says when it is there already", () => {
    expect(priceWords(d("12"), cases, d("12"))).toBe("Below what it looks worth. It is at or below your buy price.");
  });

  it("leaves the buy price out when there is none", () => {
    expect(priceWords(d("30"), cases, null)).toBe("Dearer than even the good case.");
  });
});

describe("opening", () => {
  it("keeps the first sentences and drops claim markers", () => {
    expect(opening("Mines gold in WA [C1]. Costs are $1.5 an ounce [C2][C3]. Debt is low.")).toBe("Mines gold in WA. Costs are $1.5 an ounce.");
  });
});
