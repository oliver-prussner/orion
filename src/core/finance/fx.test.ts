import { describe, expect, it } from "vitest";
import { plainDate } from "./dates";
import { FxRateMismatchError, InvalidFxRateError, convert, crossRate, fxRate, invertRate } from "./fx";
import { formatMoney, money, roundMoney } from "./money";

const day = plainDate("2026-12-15");
const usdAud = fxRate({ base: "USD", quote: "AUD", rate: "1.5234", date: day, source: "test" });

describe("FX", () => {
  it("validates rates", () => {
    expect(() => fxRate({ base: "AUD", quote: "AUD", rate: "1", date: day, source: "t" })).toThrow(InvalidFxRateError);
    expect(() => fxRate({ base: "USD", quote: "AUD", rate: "0", date: day, source: "t" })).toThrow(InvalidFxRateError);
    expect(() => fxRate({ base: "USD", quote: "AUD", rate: "-1.5", date: day, source: "t" })).toThrow(InvalidFxRateError);
    expect(() => fxRate({ base: "USD", quote: "AUD", rate: "1.5", date: day, source: " " })).toThrow(InvalidFxRateError);
  });

  // Golden: US$1,000 at 1 USD = 1.5234 AUD is A$1,523.40.
  it("converts base to quote", () => {
    expect(formatMoney(convert(money("1000", "USD"), "AUD", usdAud))).toBe("AUD 1523.40");
  });

  // Golden: A$1,523.40 back to USD with the same rate is exactly US$1,000.
  it("converts quote to base by dividing, so a round trip is exact", () => {
    expect(formatMoney(convert(money("1523.40", "AUD"), "USD", usdAud))).toBe("USD 1000.00");
  });

  // Golden: A$100 / 1.5234 = 65.6426414598923... rounds to US$65.64.
  it("rounds converted amounts only when asked", () => {
    const usd = convert(money("100", "AUD"), "USD", usdAud);
    expect(usd.amount.toSignificantDigits(15).toFixed()).toBe("65.6426414598923");
    expect(formatMoney(roundMoney(usd))).toBe("USD 65.64");
  });

  it("returns same-currency money unchanged, with or without a rate", () => {
    const m = money("5", "AUD");
    expect(convert(m, "AUD")).toBe(m);
    expect(convert(m, "AUD", usdAud)).toBe(m);
  });

  it("refuses a missing or unrelated rate", () => {
    expect(() => convert(money("1", "USD"), "AUD")).toThrow(FxRateMismatchError);
    expect(() => convert(money("1", "GBP"), "AUD", usdAud)).toThrow(FxRateMismatchError);
  });

  it("inverts a rate", () => {
    const audUsd = invertRate(usdAud);
    expect(audUsd.base).toBe("AUD");
    expect(audUsd.quote).toBe("USD");
    expect(audUsd.rate.toSignificantDigits(10).toFixed()).toBe("0.6564264146");
    expect(audUsd.source).toBe("inverse of test");
    expect(audUsd.date).toBe(day);
  });

  // Golden: AUD/USD 0.6564 x USD/JPY 149.85 = AUD/JPY 98.36154.
  it("builds a cross rate through a shared currency", () => {
    const audUsd = fxRate({ base: "AUD", quote: "USD", rate: "0.6564", date: day, source: "a" });
    const usdJpy = fxRate({ base: "USD", quote: "JPY", rate: "149.85", date: day, source: "b" });
    const audJpy = crossRate("AUD", "JPY", audUsd, usdJpy);
    expect(audJpy.rate.toFixed()).toBe("98.36154");
    expect(audJpy.source).toBe("cross of a and b");
    // Either input orientation works: JPY/USD and USD/AUD give the same answer.
    const jpyAud = crossRate("JPY", "AUD", usdJpy, audUsd);
    expect(jpyAud.rate.times(audJpy.rate).toSignificantDigits(30).toFixed()).toBe("1");
  });

  it("refuses cross rates from different dates or unconnected currencies", () => {
    const usdJpyOtherDay = fxRate({ base: "USD", quote: "JPY", rate: "150", date: plainDate("2026-12-14"), source: "b" });
    expect(() => crossRate("AUD", "JPY", usdAud, usdJpyOtherDay)).toThrow(FxRateMismatchError);
    const gbpEur = fxRate({ base: "GBP", quote: "EUR", rate: "1.19", date: day, source: "c" });
    expect(() => crossRate("AUD", "EUR", usdAud, gbpEur)).toThrow(FxRateMismatchError);
    const usdJpy = fxRate({ base: "USD", quote: "JPY", rate: "150", date: day, source: "b" });
    expect(() => crossRate("AUD", "EUR", usdAud, usdJpy)).toThrow(FxRateMismatchError);
  });
});
