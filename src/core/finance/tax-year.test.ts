import { describe, expect, it } from "vitest";
import { plainDate } from "./dates";
import { toDecimal } from "./decimal";
import type { IncomeRecord, RealisedGain } from "./ledger";
import { australianFinancialYear, heldLongEnoughForCgtDiscount, summariseFinancialYears } from "./tax-year";

const gain = (acquired: string, disposed: string, amount: string): RealisedGain => ({
  saleEventId: "s",
  securityId: "x",
  sourceEventId: "b",
  acquiredOn: plainDate(acquired),
  disposedOn: plainDate(disposed),
  quantity: toDecimal(1),
  costBase: toDecimal(0),
  proceeds: toDecimal(0),
  gain: toDecimal(amount),
  daysHeld: 0,
});
const income = (type: "dividend" | "interest", date: string, gross: string, franking = "0", withholding = "0"): IncomeRecord => ({
  eventId: "i",
  type,
  securityId: null,
  date: plainDate(date),
  gross: toDecimal(gross),
  frankingCredit: toDecimal(franking),
  withholdingTax: toDecimal(withholding),
});

describe("australianFinancialYear", () => {
  it("names the year by its 30 June", () => {
    expect(australianFinancialYear(plainDate("2025-06-30"))).toBe(2025);
    expect(australianFinancialYear(plainDate("2025-07-01"))).toBe(2026);
  });
});

describe("heldLongEnoughForCgtDiscount", () => {
  it("excludes the day of acquisition and the day of sale (ATO example dates)", () => {
    expect(heldLongEnoughForCgtDiscount(plainDate("2025-01-01"), plainDate("2026-01-01"))).toBe(false);
    expect(heldLongEnoughForCgtDiscount(plainDate("2025-01-01"), plainDate("2026-01-02"))).toBe(true);
  });
  it("handles a purchase on 29 February", () => {
    expect(heldLongEnoughForCgtDiscount(plainDate("2024-02-29"), plainDate("2025-02-28"))).toBe(false);
    expect(heldLongEnoughForCgtDiscount(plainDate("2024-02-29"), plainDate("2025-03-01"))).toBe(true);
  });
});

describe("summariseFinancialYears", () => {
  it("applies losses to non-discount gains first, then halves the rest (hand-worked)", () => {
    // FY2026: discountable 1,000; other 300; losses 500.
    // Losses: 300 against other (0 left), 200 against discountable → 800, halved → 400.
    const [fy] = summariseFinancialYears(
      [gain("2024-01-10", "2025-08-01", "1000"), gain("2025-03-01", "2025-09-01", "300"), gain("2025-02-01", "2025-10-01", "-500")],
      [],
    );
    expect(fy).toMatchObject({ financialYear: 2026 });
    expect(fy!.discountableGains.toFixed(2)).toBe("1000.00");
    expect(fy!.otherGains.toFixed(2)).toBe("300.00");
    expect(fy!.losses.toFixed(2)).toBe("500.00");
    expect(fy!.netCapitalGain.toFixed(2)).toBe("400.00");
    expect(fy!.netCapitalLoss.toFixed(2)).toBe("0.00");
  });

  it("keeps non-discount gains whole when losses are smaller", () => {
    // other 300, losses 100 → 200; discountable 1,000 halved → 500; net 700.
    const [fy] = summariseFinancialYears([gain("2024-01-10", "2025-08-01", "1000"), gain("2025-03-01", "2025-09-01", "300"), gain("2025-02-01", "2025-10-01", "-100")], []);
    expect(fy!.netCapitalGain.toFixed(2)).toBe("700.00");
  });

  it("reports a net capital loss to carry forward", () => {
    const [fy] = summariseFinancialYears([gain("2024-01-10", "2025-08-01", "100"), gain("2025-02-01", "2025-10-01", "-350")], []);
    expect(fy!.netCapitalGain.toFixed(2)).toBe("0.00");
    expect(fy!.netCapitalLoss.toFixed(2)).toBe("250.00");
  });

  it("totals income, franking and withholding per year, oldest year first", () => {
    const years = summariseFinancialYears([], [
      income("dividend", "2025-09-15", "70", "30"),
      income("dividend", "2025-03-15", "40", "0", "6"),
      income("interest", "2025-06-30", "1.25"),
    ]);
    expect(years.map((y) => [y.financialYear, y.dividends.toFixed(2), y.interest.toFixed(2), y.frankingCredits.toFixed(2), y.withholdingTax.toFixed(2)])).toEqual([
      [2025, "40.00", "1.25", "0.00", "6.00"],
      [2026, "70.00", "0.00", "30.00", "0.00"],
    ]);
  });
});
