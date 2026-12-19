import { describe, expect, it } from "vitest";
import { freeCashFlow } from "./cash-flow";
import { toDecimal as d } from "./decimal";

describe("freeCashFlow", () => {
  it("subtracts capex stored as a positive payment (hand-worked)", () => {
    expect(freeCashFlow(d("1200"), d("300"))!.toFixed()).toBe("900");
    expect(freeCashFlow(d("-50"), d("0"))!.toFixed()).toBe("-50");
  });

  it("refuses a negative capex instead of guessing its sign", () => {
    expect(freeCashFlow(d("1200"), d("-300"))).toBeNull();
  });
});
