import { describe, expect, it } from "vitest";
import { plainDate } from "./dates";
import { toDecimal } from "./decimal";
import type { ReportedPeriod } from "./ratios";
import { looksLikeSplit } from "./share-split";

const year = (y: number, shares: string, equity: string | null, profit = "10"): ReportedPeriod => ({
  fiscalPeriod: `FY${y}`,
  periodEnd: plainDate(`${y}-06-30`),
  periodLength: "annual",
  currency: "USD",
  lines: { diluted_shares: toDecimal(shares), net_income: toDecimal(profit), ...(equity ? { shareholders_equity: toDecimal(equity) } : {}) },
});

describe("looksLikeSplit (hand-worked)", () => {
  it("sees a ten for one split: ten times the shares, equity up only by the profit", () => {
    expect(looksLikeSplit(year(2025, "100", "200"), year(2026, "1000", "210"))).toBe(true);
  });
  it("sees a one for ten consolidation: a tenth of the shares and no money paid out", () => {
    expect(looksLikeSplit(year(2025, "1000", "200"), year(2026, "100", "210"))).toBe(true);
  });
  it("does not call an issue a split: twice the shares brought in 150 on equity of 200", () => {
    // Equity 200 -> 360, less profit 10, is 75% of 200; doubling the shares asks for 25%.
    expect(looksLikeSplit(year(2025, "100", "200"), year(2026, "200", "360"))).toBe(false);
  });
  it("does not call a large buyback a consolidation: 40% fewer shares, 110 paid out of 200", () => {
    // 200 -> 100 less profit 10 is -55%; 40% fewer shares asks for -10%.
    expect(looksLikeSplit(year(2025, "100", "200"), year(2026, "60", "100"))).toBe(false);
  });
  it("leaves ordinary changes alone, and says so when equity is unknown or negative", () => {
    expect(looksLikeSplit(year(2025, "100", null), year(2026, "120", null))).toBe(false);
    expect(looksLikeSplit(year(2025, "100", null), year(2026, "1000", null))).toBeNull();
    expect(looksLikeSplit(year(2025, "100", "-5"), year(2026, "1000", "5"))).toBeNull();
  });
});
