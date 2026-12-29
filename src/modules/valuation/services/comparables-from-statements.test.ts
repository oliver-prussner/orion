import { describe, expect, it } from "vitest";
import { FOREIGN_SHARE_LABEL, plainDate, toDecimal, type StatementInput } from "@/core/finance";
import { runComparables } from "@/core/valuation/comparables-inputs";
import { buildComparablesInputs, companyFigures } from "./comparables-from-statements";

// Made-up companies and figures; amounts in whole currency units after the unit.
const statements = (f: Record<string, string>, end = "2025-12-31", unit = "1"): StatementInput[] => {
  const base = { fiscalPeriod: `FY${end.slice(0, 4)}`, periodEnd: plainDate(end), periodLength: "annual" as const, currency: "USD" as const, unit: toDecimal(unit) };
  const li = (codes: string[]) => codes.filter((c) => f[c] !== undefined).map((code) => ({ code, value: toDecimal(f[code]!) }));
  return [
    { ...base, type: "income", lineItems: li(["revenue", "operating_income", "net_income", "diluted_shares"]) },
    { ...base, type: "balance_sheet", lineItems: li(["cash", "current_debt", "long_term_debt", "shareholders_equity"]) },
    { ...base, type: "cash_flow", lineItems: li(["operating_cash_flow", "capital_expenditure", "depreciation_amortization"]) },
  ];
};

const full = {
  revenue: "1000",
  operating_income: "150",
  depreciation_amortization: "50",
  net_income: "100",
  diluted_shares: "100",
  cash: "100",
  current_debt: "100",
  long_term_debt: "200",
  shareholders_equity: "500",
  operating_cash_flow: "130",
  capital_expenditure: "50",
};

describe("companyFigures", () => {
  it("leaves out a foreign company, whose traded share may not be one ordinary share", () => {
    const foreign = statements(full).map((s) => ({ ...s, lineItems: s.lineItems.map((l) => (l.code === "diluted_shares" ? { ...l, label: FOREIGN_SHARE_LABEL } : l)) }));
    expect(companyFigures({ securityId: "F", label: "NYSE:F", statements: foreign })).toMatchObject({ ok: false, reason: expect.stringContaining("foreign company") });
  });

  it("takes the latest annual period's figures, deriving EBITDA and free cash flow", () => {
    const r = companyFigures({ securityId: "T", label: "NYSE:T", statements: [...statements({ ...full, revenue: "900" }, "2024-12-31"), ...statements(full)] });
    expect(r.ok && r.company).toMatchObject({
      fiscalPeriod: "FY2025",
      periodEnd: "2025-12-31",
      revenue: "1000",
      ebit: "150",
      ebitda: "200", // 150 + 50
      freeCashFlow: "80", // 130 - 50
      debt: "300", // 100 + 200
      cash: "100",
      bookEquity: "500",
      sharesOutstanding: "100",
      unit: "1",
    });
  });

  it("scales amounts and the share count by the statement unit", () => {
    const r = companyFigures({ securityId: "M", label: "M", statements: statements({ revenue: "2", diluted_shares: "100" }, "2025-12-31", "1000000") });
    expect(r.ok && [r.company.revenue, r.company.sharesOutstanding]).toEqual(["2000000", "100000000"]);
  });

  it("explains a company that cannot be used", () => {
    expect(companyFigures({ securityId: "X", label: "X", statements: [] })).toEqual({ ok: false, reason: "No annual statements stored." });
    expect(companyFigures({ securityId: "X", label: "X", statements: statements({ revenue: "1" }) })).toEqual({ ok: false, reason: "No share count in the FY2025 statements." });
  });
});

describe("buildComparablesInputs", () => {
  const close = (price: string) => ({ close: toDecimal(price), date: "2026-12-17", currency: "USD" as const });
  // Peers: 10 shares, no debt or cash, revenue 50/40/80 at prices 10/12/8 -> EV/revenue 2, 3, 1 (as in the finance library's golden test).
  const peer = (id: string, revenue: string, price: string | null) => ({
    securityId: id,
    label: `NYSE:${id}`,
    reason: "Same market",
    statements: statements({ revenue, diluted_shares: "10" }),
    close: price ? close(price) : null,
  });

  it("builds a snapshot that values the target, listing unusable peers with reasons", () => {
    const built = buildComparablesInputs({ securityId: "T", label: "NYSE:T", statements: statements(full), close: close("20") }, [
      peer("P1", "50", "10"),
      peer("P2", "40", "12"),
      peer("P3", "80", "8"),
      peer("P4", "60", null),
      { securityId: "P5", label: "NYSE:P5", reason: "x", statements: [], close: close("5") },
    ]);
    if (!("inputs" in built)) throw new Error(built.error);
    expect(built.inputs.peers.map((p) => p.label)).toEqual(["NYSE:P1", "NYSE:P2", "NYSE:P3"]);
    expect(built.inputs.unavailable).toEqual([
      { label: "NYSE:P4", reason: "No stored price." },
      { label: "NYSE:P5", reason: "No annual statements stored." },
    ]);
    const result = runComparables(built.inputs);
    // EV/revenue quartiles 1.5, 2, 2.5 x 1000 revenue less 200 net debt over 100 shares -> 13, 18, 23.
    const evRevenue = result.implied.find((i) => i.multiple === "ev_revenue")!;
    expect([evRevenue.low?.toString(), evRevenue.mid?.toString(), evRevenue.high?.toString()]).toEqual(["13", "18", "23"]);
    // Target EV 20 x 100 + 200 = 2200 -> 2.2x revenue, 10% above the peer median.
    expect(evRevenue.premiumToMedian?.toString()).toBe("0.1");
  });

  it("refuses a target without usable statements", () => {
    expect(buildComparablesInputs({ securityId: "T", label: "NYSE:T", statements: [], close: null }, [])).toEqual({ error: "NYSE:T: No annual statements stored." });
  });
});
