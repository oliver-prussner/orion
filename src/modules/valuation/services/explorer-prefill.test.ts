import { describe, expect, it } from "vitest";
import type { CashFlowReport } from "@/core/db/repositories/cash-flows";
import { plainDate, toDecimal } from "@/core/finance";
import { explorerPrefillFromCashFlows } from "./explorer-prefill";

// Made-up Appendix 5B in whole dollars: cash 3.0m, burn 0.8m + 0.7m = 1.5m a quarter.
const report: CashFlowReport = {
  id: "00000000-0000-4000-8000-000000000001",
  securityId: "00000000-0000-4000-8000-000000000002",
  form: "5B",
  quarterEnded: plainDate("2026-09-30"),
  currency: "AUD",
  cash: toDecimal("3000000"),
  operating: toDecimal("-800000"),
  investing: toDecimal("-700000"),
  financing: null,
  unusedFacilities: toDecimal("0"),
  sharesOnIssue: toDecimal("100000000"),
  sourceDescription: "Made-up quarterly report",
  sourceUrl: null,
};

describe("explorer form from the latest cash flow report", () => {
  it("fills cash, shares, the raise for four quarters and its price at a 15% discount", () => {
    // Four quarters need 6.0m; funding is 3.0m, so 3.0m to raise at 0.20 x 0.85 = 0.17.
    const p = explorerPrefillFromCashFlows(report, { close: toDecimal("0.20"), currency: "AUD", date: "2026-12-18" });
    expect(p.values).toEqual({
      unit: "1000000",
      currency: "AUD",
      cash: "3",
      fundingNeeded: "3",
      sharesOnIssue: "100000000",
      issuePrice: "0.17",
      balanceSource: "Appendix 5B, quarter ended 2026-09-30: Made-up quarterly report",
    });
    expect(p.snapshot).toMatchObject({ raise: { amount: "3000000", targetQuarters: 4, issuePrice: "0.17" } });
  });

  it("leaves the raise price for ollie without a same-currency price, and assumes no raise when funded", () => {
    expect(explorerPrefillFromCashFlows(report, { close: toDecimal("0.20"), currency: "USD", date: "2026-12-18" }).values.issuePrice).toBeUndefined();
    const funded = explorerPrefillFromCashFlows({ ...report, cash: toDecimal("9000000") }, null).values;
    expect(funded.fundingNeeded).toBe("0");
    expect(funded.issuePrice).toBeUndefined();
  });
});
