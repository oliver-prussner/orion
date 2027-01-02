import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import type { FactSheet, FactSheetResult } from "./fact-sheet";
import { runComparables } from "@/core/valuation/comparables-inputs";
import { peerCheck, peerSnapshot } from "./peer-check";

// Made-up companies and figures only, in millions.
const M = 1_000_000;
const DAY = plainDate("2026-09-30");
type Figures = Record<string, number>;
const lines = (f: Figures) => new Map(Object.entries(f).map(([code, v]) => [code, { code, label: code, value: toDecimal(v).times(M) }]));
function sheet(security: string, f: Figures, more: { facts?: object; sheet?: object } = {}): FactSheet {
  return {
    security, newest: { form: "10-Q", filedOn: plainDate("2026-11-04"), url: "https://sec.example/x", balanceDay: DAY }, old: false, figuresBehind: false,
    cover: { on: DAY, total: toDecimal(10 * M), classes: [] }, loans: [], later: [],
    facts: {
      deposits: null, propertyTrust: null, currency: "USD", international: false, balanceDay: DAY, from: plainDate("2025-10-01"), lines: lines(f), debtHoldsLeases: false, shortLoans: null, interestIs: null, otherClaims: null, restated: false,
      years: [{ lines: lines({ revenue: 110 }) }, { lines: lines({ revenue: 100 }) }], ...more.facts,
    },
    ...more.sheet,
  } as unknown as FactSheet;
}
/** Profit before interest 10, profit 5, no debt: at a price of p, EV/EBIT is p and P/E is 2p. */
const plain = { revenue: 100, operating_income: 10, net_income: 5, shareholders_equity: 50, operating_cash_flow: 12, capital_expenditure: 2, cash: 0 };
const closes = (prices: Record<string, number>) => new Map(Object.entries(prices).map(([s, p]) => [s, { close: toDecimal(p), on: plainDate("2026-12-31") }]));
const PRICES = { "NYSE:T": 8, "NYSE:A": 10, "NYSE:B": 12, "NYSE:C": 14 };
const PEERS = ["NYSE:A", "NYSE:B", "NYSE:C"];
const target = (extra: Figures = {}) => sheet("NYSE:T", { ...plain, operating_income: 20, ...extra });
const check = (sheets: FactSheetResult[], prices: Record<string, number> = PRICES, peers = PEERS) => peerCheck("NYSE:T", peers, sheets, closes(prices));

describe("peerCheck (D-193)", () => {
  it("values the company on its peers' multiples, after its own debt and cash", () => {
    const r = check([target({ long_term_debt: 30, current_debt: 10, cash: 15, short_term_investments: 5 }), ...PEERS.map((p) => sheet(p, plain))]);
    // Peers' EV/EBIT are 10, 12 and 14. Target: 12 x 20 less net debt of 20 is 220, over 10 shares.
    expect(r).toMatchObject({
      company: { close: "US$8 on 2026-12-31", salesGrowthLastYear: "10.0%", operatingMargin: "20.0%", multiples: { "EV / EBIT": "5.0", "P / E": "16.0", "EV / EBITDA": "missing" } },
      leftOut: [],
      worthOnPeersMultiples: expect.arrayContaining([
        { multiple: "EV / EBIT", peersMedian: "12.0", peersUsed: 3, low: "20.00", middle: "22.00", high: "24.00", companyAgainstMedian: "-58%" },
        expect.objectContaining({ multiple: "P / E", middle: "12.00", companyAgainstMedian: "-33%" }),
        expect.objectContaining({ multiple: "P / FCF", middle: "12.00" }),
      ]),
    });
  });

  it("names every peer it leaves out with the reason, and gives no value on fewer than three", () => {
    const r = check(
      [target(), sheet("NYSE:A", plain), sheet("NYSE:B", plain), sheet("NYSE:C", plain, { facts: { deposits: toDecimal(1) } }), sheet("NYSE:D", plain, { sheet: { newest: { form: "20-F" } } }), sheet("NYSE:E", plain, { facts: { balanceDay: plainDate("2026-03-31") } }), { security: "NYSE:F", problem: "Made-up problem." }],
      { ...PRICES, "NYSE:D": 1, "NYSE:E": 1 },
      [...PEERS, "NYSE:D", "NYSE:E", "NYSE:F", "NYSE:G"],
    );
    expect("leftOut" in r && Object.fromEntries(r.leftOut!.map((l) => [l.security, l.why]))).toEqual({
      "NYSE:C": expect.stringContaining("bank"), "NYSE:D": expect.stringContaining("foreign"), "NYSE:E": expect.stringContaining("6 months"), "NYSE:F": "Made-up problem.", "NYSE:G": "It was not read.",
    });
    expect(r).toMatchObject({ range: null, peers: [{ security: "NYSE:A" }, { security: "NYSE:B" }] });
  });

  it("uses nothing that rests on debt when some of it is missing", () => {
    const r = check([target(), sheet("NYSE:A", { ...plain, interest_expense: 4 }), sheet("NYSE:B", plain), sheet("NYSE:C", plain)]);
    expect(r).toMatchObject({ peers: [{ multiples: { "EV / EBIT": "missing", "P / E": "20.0" }, warnings: [expect.stringContaining("debt was not found")] }, {}, {}] });
    expect("worthOnPeersMultiples" in r && r.worthOnPeersMultiples!.find((w) => w.multiple === "EV / EBIT")).toMatchObject({ none: expect.stringContaining("2 peer values") });
  });

  it("keeps every figure, price and reason, so the stored comparison works out the same (D-199)", () => {
    const sheets = [target({ long_term_debt: 30, cash: 10 }), ...PEERS.map((p) => sheet(p, plain, { facts: { otherClaims: toDecimal(50 * M) } }))];
    const reasons = PEERS.map((security) => ({ security, reason: `Made-up reason for ${security}` }));
    const kept = peerSnapshot({ security: "NYSE:T", id: "t-id" }, [...reasons, { security: "NYSE:G", reason: "Made up" }], sheets, closes(PRICES));
    if (!("inputs" in kept)) throw new Error(kept.problem);
    expect(kept.inputs).toMatchObject({ madeBy: "claude", target: { companyId: "t-id", label: "NYSE:T", debt: "30", price: "8", priceDate: "2026-12-31" }, peers: [{ label: "NYSE:A", otherClaims: "50", reason: "Made-up reason for NYSE:A" }, {}, {}], unavailable: [{ label: "NYSE:G", reason: "It was not read." }] });
    const shown = check(sheets);
    // Peers' preferred shares count: EV/EBIT of 15, 17 and 19, not 10, 12 and 14.
    expect("worthOnPeersMultiples" in shown && shown.worthOnPeersMultiples!.find((w) => w.multiple === "EV / EBIT")).toMatchObject({ peersMedian: "17.0" });
    expect("range" in shown && shown.range!.middle).toBe(runComparables(kept.inputs).range!.mid.toFixed(2));
  });

  it("does not compare a company without a close of its own", () => {
    expect(check([target(), ...PEERS.map((p) => sheet(p, plain))], { "NYSE:A": 10 })).toEqual({ problem: "NYSE:T can't be compared: No close was found." });
  });
});
