import { describe, expect, it } from "vitest";
import { toDecimal as d, type CapitalGainsYear } from "@/core/finance";
import { discountTaken, gainsYears } from "./gains-view";

const year = (over: Partial<Record<"discountableGains" | "otherGains" | "losses" | "lossesBroughtForward" | "lossesBroughtForwardUsed" | "netCapitalGain" | "lossesCarriedForward", string>>, financialYear = 2026): CapitalGainsYear => {
  const v = (k: keyof typeof over) => d(over[k] ?? "0");
  return {
    financialYear,
    discountableGains: v("discountableGains"),
    otherGains: v("otherGains"),
    losses: v("losses"),
    lossesBroughtForward: v("lossesBroughtForward"),
    lossesBroughtForwardUsed: v("lossesBroughtForwardUsed"),
    netCapitalGain: v("netCapitalGain"),
    lossesCarriedForward: v("lossesCarriedForward"),
    disposals: [],
  };
};

describe("discountTaken", () => {
  it("is half of what is left of the discountable gains", () => {
    // 1000 discountable, 200 other, 300 lost: losses use the 200 first, then 100 of the 1000. 900 left, half is 450.
    expect(discountTaken(year({ discountableGains: "1000", otherGains: "200", losses: "300", netCapitalGain: "450" })).toString()).toBe("450");
  });
  it("is nothing when losses are larger than gains", () => {
    expect(discountTaken(year({ discountableGains: "100", losses: "500", lossesCarriedForward: "400" })).toString()).toBe("0");
  });
});

describe("gainsYears", () => {
  it("shows the newest year first, and only the steps that count", () => {
    const [now, before] = gainsYears([year({ losses: "50", lossesCarriedForward: "50" }, 2026), year({ discountableGains: "350", lossesBroughtForward: "50", lossesBroughtForwardUsed: "50", netCapitalGain: "150" }, 2027)], 2027, String);
    expect(now).toMatchObject({ label: "FY2027", heading: "Net capital gain, year to 30 June 2027, so far", net: "$150.00", carried: null });
    expect(now!.steps.map((s) => `${s.label} ${s.value}`)).toEqual(["Gains held over 12 months +$350.00", "Losses from earlier years −$50.00", "12-month discount −$150.00"]);
    expect(before).toMatchObject({ net: "$0.00", carried: "$50.00", steps: [{ label: "Losses this year", value: "−$50.00" }] });
  });
});
