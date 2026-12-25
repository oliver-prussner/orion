import { describe, expect, it } from "vitest";
import { plainDate } from "./dates";
import { Decimal } from "./decimal";
import { frankingCreditFor, incomeView, type ProviderDividend } from "./income";
import { replayLedger, type LedgerEvent } from "./ledger";
import { money } from "./money";
import type { HoldingValue } from "./valuation";

const d = plainDate;
const D = (n: string | number) => new Decimal(n);

// Hand-worked. A: an ASX share with no provider history, so estimates come from the ledger.
// 100 bought in 2025, 100 more in June 2026; paid 0.50 a unit, fully franked, in March and September.
// U: a US share, 10 units, whose provider history shows US$1 in February and August; US$1.10 is declared for February 2027
// (replacing the February estimate), and US$0.50 went ex on 1 December and pays in January.
const events: LedgerEvent[] = [
  { id: "1", type: "buy", date: d("2025-06-01"), securityId: "A", quantity: D(100), amount: money(1000, "AUD"), fees: money(0, "AUD") },
  { id: "2", type: "buy", date: d("2026-01-10"), securityId: "U", quantity: D(10), amount: money(1000, "USD"), fees: money(0, "USD"), fxRate: D("1.5") },
  { id: "3", type: "dividend", date: d("2026-03-20"), exDate: d("2026-03-01"), securityId: "A", amount: money(50, "AUD"), frankingCredit: money("21.43", "AUD") },
  { id: "4", type: "buy", date: d("2026-06-01"), securityId: "A", quantity: D(100), amount: money(1000, "AUD"), fees: money(0, "AUD") },
  { id: "5", type: "dividend", date: d("2026-08-20"), exDate: d("2026-08-10"), securityId: "U", amount: money(10, "USD"), withholdingTax: money("1.5", "USD"), fxRate: D("1.6") },
  { id: "6", type: "dividend", date: d("2026-09-20"), exDate: d("2026-09-01"), securityId: "A", amount: money(100, "AUD"), frankingCredit: money("42.86", "AUD") },
];
const holding = (securityId: string, units: number, close: string, currency: "AUD" | "USD", rate: string, costBase: number): HoldingValue => ({
  securityId,
  quantity: D(units),
  costBase: D(costBase),
  price: { close: D(close), currency, date: d("2026-12-19") },
  marketValue: D(units).times(close).times(rate),
  unrealisedGain: null,
});
const usd = (exDate: string, payDate: string, amount: string): ProviderDividend => ({
  securityId: "U",
  exDate: d(exDate),
  payDate: d(payDate),
  amount: D(amount),
  currency: "USD",
  frankingPercent: null,
  provider: "EODHD",
});

const view = incomeView({
  asOf: d("2026-12-20"),
  baseCurrency: "AUD",
  accounts: [{ events, ledger: replayLedger("AUD", events), holdings: [holding("A", 200, "11", "AUD", "1", 2000), holding("U", 10, "110", "USD", "1.6", 1500)] }],
  dividends: [usd("2026-02-10", "2026-02-20", "1"), usd("2026-08-10", "2026-08-20", "1"), usd("2026-12-01", "2027-01-05", "0.5"), usd("2027-02-08", "2027-02-18", "1.1")],
});
const s = (x: Decimal | null) => (x === null ? null : x.toFixed(6));

describe("income view", () => {
  it("works out franking credits at the company tax rate", () => {
    expect(frankingCreditFor(D(70), D(100)).toFixed(2)).toBe("30.00");
    expect(frankingCreditFor(D(70), D(50)).toFixed(2)).toBe("15.00");
    expect(frankingCreditFor(D(75), D(100), D("0.25")).toFixed(2)).toBe("25.00");
  });

  it("counts what was received in the last 12 months from the ledger", () => {
    // A: 50 + 100, franking 64.29. U: US$10 at 1.6 = 16, less 2.40 withheld = 13.60 in cash.
    expect([view.received.cash, view.received.franking, view.received.grossedUp].map((x) => x.toFixed(2))).toEqual(["163.60", "64.29", "230.29"]);
  });

  it("expects declared dividends first and repeats last year's for the rest, saying which is which", () => {
    expect(view.payments.map((p) => [p.securityId, p.payDate, p.basis, p.cash.toFixed(2), p.frankingCredit.toFixed(2)])).toEqual([
      // Ex-date already passed: the 10 units held before it. 0.50 x 10 x 1.6.
      ["U", "2027-01-05", "declared", "8.00", "0.00"],
      ["U", "2027-02-18", "declared", "17.60", "0.00"],
      // 50 / 100 units = 0.50 a unit, now on 200 units; franking in the same proportion as received.
      ["A", "2027-03-20", "estimate", "100.00", "42.86"],
      ["U", "2027-08-20", "estimate", "16.00", "0.00"],
      ["A", "2027-09-20", "estimate", "100.00", "42.86"],
    ]);
    expect(view.payments[2]!.source).toBe("Estimate: repeats the 2026-03-20 dividend in your ledger");
    expect(view.payments[3]!.source).toBe("Estimate: repeats the 2026-08-10 dividend (EODHD)");
    expect([view.expected.cash, view.expected.declared, view.expected.estimated, view.expected.franking].map((x) => x.toFixed(2))).toEqual(["241.60", "25.60", "216.00", "85.72"]);
  });

  it("works out yields on today's value and on cost", () => {
    // 241.60 / 3,960; (241.60 + 85.72) / 3,960; 241.60 / 3,500.
    expect([view.yield, view.grossedUpYield, view.yieldOnCost].map(s)).toEqual(["0.061010", "0.082657", "0.069029"]);
    const a = view.holdings.find((h) => h.securityId === "A")!;
    expect([a.yield, a.grossedUpYield, a.yieldOnCost].map(s)).toEqual(["0.090909", "0.129873", "0.100000"]);
    expect(a.estimated).toBe(true);
  });

  it("lays out the next 12 months by month paid", () => {
    expect(view.calendar.map((m) => m.month)).toEqual(["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07", "2027-08", "2027-09", "2027-10", "2027-11", "2027-12"]);
    const by = new Map(view.calendar.map((m) => [m.month, [m.declared.toFixed(2), m.estimated.toFixed(2), m.franking.toFixed(2)]]));
    expect(by.get("2027-01")).toEqual(["8.00", "0.00", "0.00"]);
    expect(by.get("2027-03")).toEqual(["0.00", "100.00", "42.86"]);
    expect(by.get("2027-06")).toEqual(["0.00", "0.00", "0.00"]);
  });

  it("does not expect a declared dividend the ledger already holds, and says when nothing is expected", () => {
    const paid: LedgerEvent[] = [
      ...events,
      { id: "8", type: "buy", date: d("2026-11-01"), securityId: "Z", quantity: D(5), amount: money(50, "AUD"), fees: money(0, "AUD") },
      // Entered from the statement with the ex-date; the provider's pay date differs.
      { id: "7", type: "dividend", date: d("2026-12-18"), exDate: d("2026-12-01"), securityId: "U", amount: money(5, "USD"), fxRate: D("1.6") },
    ];
    const v = incomeView({
      asOf: d("2026-12-20"),
      baseCurrency: "AUD",
      accounts: [{ events: paid, ledger: replayLedger("AUD", paid), holdings: [holding("U", 10, "110", "USD", "1.6", 1500), holding("Z", 5, "10", "AUD", "1", 50)] }],
      dividends: [usd("2026-12-01", "2027-01-05", "0.5")],
    });
    expect(v.payments.filter((p) => p.basis === "declared")).toEqual([]);
    expect(v.holdings.find((h) => h.securityId === "Z")!.note).toBe("No dividends in the last 12 months and none declared.");
    // A holding whose history was never read must not claim there were none.
    const unread = incomeView({
      asOf: d("2026-12-20"),
      baseCurrency: "AUD",
      accounts: [{ events: paid, ledger: replayLedger("AUD", paid), holdings: [holding("Z", 5, "10", "AUD", "1", 50)] }],
      dividends: [],
      unchecked: new Set(["Z"]),
    });
    expect(unread.holdings.find((h) => h.securityId === "Z")!.note).toBe("Dividend history not loaded yet, so any dividends are missing here.");
  });
});
