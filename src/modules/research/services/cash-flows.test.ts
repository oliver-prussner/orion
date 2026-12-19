import { describe, expect, it } from "vitest";
import type { CashFlowReport } from "@/core/db/repositories/cash-flows";
import { currency, plainDate, toDecimal as d } from "@/core/finance";
import type { OrionEvent } from "@/core/db/repositories/events";
import { CashFlowFormError, parseCashFlowForm, runwayView, waitingQuarterlyReport } from "./cash-flows";

// Made-up explorer figures, hand-checked.
const SEC = "00000000-0000-4000-8000-000000000198";
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const base = {
  securityId: SEC,
  form: "5B",
  quarterEnded: "2026-09-30",
  currency: "aud",
  unit: "1000",
  cash: "8000",
  operating: "-500",
  investing: "-1500",
  sourceDescription: "Appendix 5B for the September quarter",
};

describe("parseCashFlowForm", () => {
  it("scales figures typed in thousands and keeps optional fields empty", () => {
    const r = parseCashFlowForm(form({ ...base, sharesOnIssue: "400000000" }));
    expect([r.cash.toString(), r.operating.toString(), r.investing.toString(), r.unusedFacilities.toString(), r.financing, r.sharesOnIssue!.toString(), r.currency, r.sourceUrl]).toEqual([
      "8000000",
      "-500000",
      "-1500000",
      "0",
      null,
      "400000000",
      "AUD",
      null,
    ]);
  });

  it("explains bad input", () => {
    expect(() => parseCashFlowForm(form({ ...base, cash: "-1" }))).toThrow(CashFlowFormError);
    expect(() => parseCashFlowForm(form({ ...base, operating: "1,000" }))).toThrow(/no \$ or commas/);
    expect(() => parseCashFlowForm(form({ ...base, sourceUrl: "http://example.com" }))).toThrow(/https/);
    expect(() => parseCashFlowForm(form({ ...base, unusedFacilities: "-5" }))).toThrow(/facilities/);
  });
});

const report = (quarterEnded: string, operating: string, investing: string, cash: string, shares: string | null = "400000000"): CashFlowReport => ({
  id: quarterEnded,
  securityId: SEC,
  form: "5B",
  quarterEnded: plainDate(quarterEnded),
  currency: currency("AUD"),
  cash: d(cash),
  operating: d(operating),
  investing: d(investing),
  financing: null,
  unusedFacilities: d(0),
  sharesOnIssue: shares === null ? null : d(shares),
  sourceDescription: "Appendix 5B",
  sourceUrl: null,
});

describe("runwayView", () => {
  it("works out runway, average burn and the dilution of a raise to fund four quarters", () => {
    const v = runwayView([report("2026-09-30", "-500000", "-1500000", "6000000"), report("2026-06-30", "-500000", "-500000", "8000000")], { close: d("0.10"), currency: "AUD" })!;
    // Burn 2,000,000 → 3 quarters; average (2,000,000 + 1,000,000) / 2 = 1,500,000 → 4 quarters.
    expect([v.runway.quarters!.toString(), v.averageBurn.toString(), v.averageQuarters!.toString(), v.quartersAveraged]).toEqual(["3", "1500000", "4", 2]);
    // Raise 4 × 2,000,000 − 6,000,000 = 2,000,000 at 0.085 → 23,529,411.76… new shares; 23.53 / 423.53 = 5.56%.
    expect(v.raise.toString()).toBe("2000000");
    expect(v.dilution!.issuePrice.toString()).toBe("0.085");
    expect(v.dilution!.dilution.toFixed(4)).toBe("0.0556");
  });

  it("says why dilution is not estimated", () => {
    expect(runwayView([], null)).toBeNull();
    expect(runwayView([report("2026-09-30", "-1", "0", "100", null)], null)!.dilutionNote).toMatch(/no raise/);
    expect(runwayView([report("2026-09-30", "-100", "0", "100", null)], null)!.dilutionNote).toMatch(/shares on issue/);
    expect(runwayView([report("2026-09-30", "-100", "0", "100")], { close: d(1), currency: "USD" })!.dilutionNote).toMatch(/AUD share price/);
  });
});

describe("waitingQuarterlyReport", () => {
  const event = (occurredOn: string, title: string, status: "active" | "withdrawn" = "active"): OrionEvent => ({
    id: `00000000-0000-4000-8000-${occurredOn.replaceAll("-", "").padStart(12, "0")}`,
    kind: "announcement",
    category: "periodic_report",
    occurredOn: plainDate(occurredOn),
    publishedAt: null,
    retrievedAt: new Date("2026-12-19T00:00:00Z"),
    title,
    materiality: "info",
    status,
    source: "user",
    sourceDescription: "CommSec alert email",
    url: null,
    details: {},
    manual: false,
    securities: [],
  });
  const today = plainDate("2026-12-19");

  it("picks the newest report lodged after the latest saved quarter's lodgement window", () => {
    const saved = [report("2026-06-30", "-500", "-1500", "6000")];
    const events = [
      event("2026-07-28", "Quarterly Activities and Cashflow Report"), // the saved quarter's own report
      event("2026-10-29", "September 2026 Quarterly Activities Report and Appendix 5B"),
      event("2026-11-02", "Drilling results at the main prospect"),
    ];
    expect(waitingQuarterlyReport(events, saved, today)?.occurredOn).toBe("2026-10-29");
  });

  it("is null when the latest quarter is already saved", () => {
    const saved = [report("2026-09-30", "-500", "-1500", "6000")];
    expect(waitingQuarterlyReport([event("2026-10-29", "Quarterly Activities Report and Appendix 5B")], saved, today)).toBeNull();
  });

  it("with nothing saved, counts reports from the last 120 days only, and not withdrawn ones", () => {
    expect(waitingQuarterlyReport([event("2026-07-28", "Appendix 4C quarterly cash flow report")], [], today)).toBeNull();
    expect(waitingQuarterlyReport([event("2026-10-30", "Appendix 4C quarterly cash flow report", "withdrawn")], [], today)).toBeNull();
    expect(waitingQuarterlyReport([event("2026-10-30", "Appendix 4C quarterly cash flow report")], [], today)?.title).toContain("4C");
  });
});
