import { describe, expect, it } from "vitest";
import { factorOf } from "./stress";

describe("factorOf", () => {
  it("maps linked commodities and rate series to scenario factors", () => {
    expect(factorOf("commodity", " Gold ")).toBe("commodity:gold");
    expect(factorOf("macro_series", "RBA cash rate")).toBe("interest_rates");
    expect(factorOf("macro_series", "Australian CPI")).toBe("macro:australian cpi");
    expect(factorOf("theme", "AI")).toBeNull();
    expect(factorOf("commodity", "  ")).toBeNull();
  });
});
