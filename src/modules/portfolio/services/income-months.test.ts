import { describe, expect, it } from "vitest";
import { currency, plainDate as on, toDecimal as d, type ExpectedPayment, type IncomeMonth } from "@/core/finance";
import { incomeMonths } from "./income-months";

const month = (m: string, declared: string, estimated: string): IncomeMonth => ({ month: m, declared: d(declared), estimated: d(estimated), franking: d(0) });
const payment = (over: Partial<ExpectedPayment>): ExpectedPayment => ({
  securityId: "a",
  exDate: on("2027-01-09"),
  payDate: on("2027-01-30"),
  payDateUnknown: false,
  perShare: d("0.66"),
  currency: currency("AUD"),
  units: d("100"),
  cash: d("66"),
  frankingCredit: d("0"),
  basis: "declared",
  source: "Declared, test",
  ...over,
});

describe("incomeMonths", () => {
  // The best month (200) is 100 high, so 50 declared is 25 and 100 estimated is 50.
  const view = { asOf: on("2026-12-29"), calendar: [month("2026-12", "0", "0"), month("2027-01", "50", "100"), month("2027-02", "200", "0")], payments: [payment({}), payment({ payDate: on("2027-02-11"), basis: "estimate", payDateUnknown: true })] };
  const months = incomeMonths(view, (id) => id.toUpperCase());

  it("scales columns to the best month and names them", () => {
    expect(months.map((m) => [m.letter, m.name, m.total, m.declared, m.estimated])).toEqual([
      ["D", "December 2026", "$0", 0, 0],
      ["J", "January 2027", "$150", 25, 50],
      ["F", "February 2027", "$200", 100, 0],
    ]);
  });

  it("puts each payment in the month it is paid, with its working", () => {
    expect(months.map((m) => m.payments.length)).toEqual([0, 1, 1]);
    expect(months[1]!.payments[0]).toMatchObject({ ticker: "A", cash: "$66.00", when: "Paid 30 Jan 2027", working: "100 units at AUD 0.66, ex-dividend 9 Jan 2027. No franking credit. Declared, test." });
    expect(months[2]!.payments[0]!.when).toBe("Pay date not published. Goes ex-dividend 9 Jan 2027");
  });

  it("draws nothing when no income is expected", () => {
    expect(incomeMonths({ asOf: on("2026-12-29"), calendar: [month("2027-01", "0", "0")], payments: [] }, String)[0]).toMatchObject({ declared: 0, estimated: 0, total: "$0" });
  });
});
