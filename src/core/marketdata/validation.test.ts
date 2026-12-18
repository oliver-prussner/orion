import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import { ProviderError } from "./errors";
import { validateCorporateActions, validateFxQuotes, validatePriceBars, validateStatements } from "./validation";
import type { PriceBar } from "./types";

const d = plainDate;
const bar = (date: string, close: string, extra: Partial<PriceBar> = {}): PriceBar => ({
  date: d(date),
  open: null,
  high: null,
  low: null,
  close: toDecimal(close),
  adjustedClose: null,
  volume: null,
  currency: "AUD",
  ...extra,
});
const range = { from: d("2026-12-01"), to: d("2026-12-31") };
const invalid = (fn: () => unknown, pattern: RegExp) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ProviderError);
    expect((e as ProviderError).kind).toBe("invalid_response");
    expect((e as Error).message).toMatch(pattern);
    return;
  }
  throw new Error("expected a ProviderError");
};

describe("validatePriceBars", () => {
  it("accepts ordered bars", () => {
    expect(validatePriceBars("p", [bar("2026-12-01", "1"), bar("2026-12-02", "1")], range)).toHaveLength(2);
  });
  it("rejects duplicates, disorder, out-of-range dates, negatives and high below low", () => {
    invalid(() => validatePriceBars("p", [bar("2026-12-01", "1"), bar("2026-12-01", "1")]), /duplicate/);
    invalid(() => validatePriceBars("p", [bar("2026-12-02", "1"), bar("2026-12-01", "1")]), /out of order/);
    invalid(() => validatePriceBars("p", [bar("2027-01-01", "1")], range), /outside/);
    invalid(() => validatePriceBars("p", [bar("2026-12-01", "-1")]), /negative/);
    invalid(
      () => validatePriceBars("p", [bar("2026-12-01", "1", { high: toDecimal(1), low: toDecimal(2) })]),
      /high below low/,
    );
  });
});

describe("validateFxQuotes", () => {
  it("rejects same-currency pairs and non-positive rates", () => {
    invalid(() => validateFxQuotes("p", [{ base: "AUD", quote: "AUD", date: d("2026-12-01"), rate: toDecimal(1) }]), /both AUD/);
    invalid(() => validateFxQuotes("p", [{ base: "USD", quote: "AUD", date: d("2026-12-01"), rate: toDecimal(0) }]), /non-positive/);
  });
});

describe("validateStatements", () => {
  const base = {
    type: "income" as const,
    fiscalPeriod: "FY2026",
    periodStart: d("2025-07-01"),
    periodEnd: d("2026-06-30"),
    periodLength: "annual" as const,
    accountingStandard: "ifrs" as const,
    currency: "AUD" as const,
    unit: toDecimal(1),
    lineItems: [{ label: "Revenue", code: null, value: toDecimal(1) }],
  };
  it("rejects reversed periods, zero units and unlabeled lines", () => {
    invalid(() => validateStatements("p", [{ ...base, periodStart: d("2026-07-01") }]), /starts after/);
    invalid(() => validateStatements("p", [{ ...base, unit: toDecimal(0) }]), /unit/);
    invalid(() => validateStatements("p", [{ ...base, lineItems: [{ label: " ", code: null, value: toDecimal(1) }] }]), /label/);
  });

  it("checks the period length and standard line codes", () => {
    expect(validateStatements("p", [{ ...base, lineItems: [{ label: "Sales", code: "revenue", value: toDecimal(1) }] }])).toHaveLength(1);
    invalid(() => validateStatements("p", [{ ...base, periodLength: "half_year" }]), /annual, not half_year/);
    invalid(() => validateStatements("p", [{ ...base, periodStart: d("2026-06-01") }]), /not a recognisable/);
    invalid(() => validateStatements("p", [{ ...base, lineItems: [{ label: "X", code: "made_up", value: toDecimal(1) }] }]), /unknown line code/);
    invalid(() => validateStatements("p", [{ ...base, lineItems: [{ label: "Cash", code: "cash", value: toDecimal(1) }] }]), /balance_sheet statement/);
    const twice = [{ label: "Revenue", code: "revenue", value: toDecimal(1) }, { label: "Sales", code: "revenue", value: toDecimal(2) }];
    invalid(() => validateStatements("p", [{ ...base, lineItems: twice }]), /appears twice/);
  });
});

describe("validateCorporateActions", () => {
  const div = {
    type: "dividend" as const,
    exDate: d("2026-12-05"),
    payDate: d("2026-12-20"),
    amount: toDecimal("0.10"),
    currency: "AUD" as const,
    frankingPercent: toDecimal(100),
  };
  it("accepts a fully franked dividend", () => {
    expect(validateCorporateActions("p", [div], range)).toHaveLength(1);
  });
  it("rejects bad dividends and splits", () => {
    invalid(() => validateCorporateActions("p", [{ ...div, amount: toDecimal(0) }]), /amount/);
    invalid(() => validateCorporateActions("p", [{ ...div, frankingPercent: toDecimal(101) }]), /franking/);
    invalid(() => validateCorporateActions("p", [{ ...div, payDate: d("2026-12-01") }]), /paid before/);
    invalid(() => validateCorporateActions("p", [{ ...div, exDate: d("2027-01-05") }], range), /outside/);
    invalid(
      () => validateCorporateActions("p", [{ type: "split", exDate: d("2026-12-05"), from: toDecimal(0), to: toDecimal(2) }]),
      /ratio/,
    );
  });
});
