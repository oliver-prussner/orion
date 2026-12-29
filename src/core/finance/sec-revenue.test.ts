import { describe, expect, it } from "vitest";
import { toDecimal } from "./decimal";
import { SEC_REVENUE_TAGS, totalRevenueTag } from "./sec-revenue";

const [TOTAL, CONTRACT, WITH_TAX] = SEC_REVENUE_TAGS;
const pick = (values: Record<string, string>) => totalRevenueTag((tag) => (values[tag] === undefined ? undefined : toDecimal(values[tag])));

describe("total revenue tag", () => {
  it("takes Revenues over a lower contract figure", () => {
    expect(pick({ [TOTAL]: "100", [CONTRACT]: "40" })).toBe(TOTAL);
    expect(pick({ [TOTAL]: "100", [CONTRACT]: "125" })).toBe(TOTAL);
  });
  it("takes contract revenue when Revenues is only part of the business", () => {
    expect(pick({ [TOTAL]: "100", [CONTRACT]: "126" })).toBe(CONTRACT);
    expect(pick({ [TOTAL]: "0", [CONTRACT]: "10" })).toBe(CONTRACT);
  });
  it("takes whatever is filed, before tax first", () => {
    expect(pick({ [WITH_TAX]: "10" })).toBe(WITH_TAX);
    expect(pick({ [WITH_TAX]: "10", [CONTRACT]: "9" })).toBe(CONTRACT);
    expect(pick({})).toBeNull();
  });
});
