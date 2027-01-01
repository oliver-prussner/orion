import { describe, expect, it } from "vitest";
import { factorValue } from "./factor-value";

describe("factorValue", () => {
  it("writes each figure in its own unit", () => {
    expect(factorValue("excess_return_3y", "0.2817")).toBe("28.2% a year");
    expect(factorValue("bear_loss", "0.1212")).toBe("12.1%");
    expect(factorValue("growth_gap", "-0.05")).toBe("\u22125.0% a year");
    expect(factorValue("upside_to_downside", "13.6186")).toBe("13.6 times");
    expect(factorValue("price_to_200d", "0.9712")).toBe("0.97 times");
    expect(factorValue("net_debt_to_ebitda", "-1.5")).toBe("\u22121.5 times");
    expect(factorValue("runway_quarters", "6")).toBe("6 quarters");
  });
  it("leaves an unknown measure as a plain rounded number, and other text alone", () => {
    expect(factorValue("made_up", "1234.5678")).toBe("1234.6");
    expect(factorValue("made_up", "n/a")).toBe("n/a");
  });
});
