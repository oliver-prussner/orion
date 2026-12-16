import { describe, expect, it } from "vitest";
import { InvalidDateError, plainDate } from "./dates";
import { PERIOD_CODES, isPeriodCode, periodRange } from "./periods";

const d = plainDate;
const longHistory = { asOf: d("2026-12-16"), inception: d("2025-04-01") };

describe("periodRange", () => {
  it.each([
    ["1M", "2026-11-16"],
    ["3M", "2026-09-16"],
    ["YTD", "2025-12-31"],
    ["1Y", "2025-12-16"],
    ["ALL", "2025-04-01"],
  ] as const)("%s as at 16 Dec 2026 starts on %s", (period, start) => {
    expect(periodRange(period, longHistory)).toEqual({
      period,
      start,
      end: "2026-12-16",
      clampedToInception: false,
    });
  });

  it("clamps month periods to month ends", () => {
    const opts = { asOf: d("2026-03-31"), inception: d("2020-01-01") };
    expect(periodRange("1M", opts).start).toBe("2026-02-28");
    expect(periodRange("3M", { ...opts, asOf: d("2026-05-31") }).start).toBe("2026-02-28");
    expect(periodRange("1Y", { ...opts, asOf: d("2025-02-28") }).start).toBe("2024-02-28");
    expect(periodRange("1Y", { ...opts, asOf: d("2024-02-29") }).start).toBe("2023-02-28");
  });

  it("YTD on 1 January covers one day from 31 December", () => {
    expect(periodRange("YTD", { asOf: d("2027-01-01"), inception: d("2025-04-01") }).start).toBe("2026-12-31");
  });

  it("shortens a period that reaches before inception and says so", () => {
    const young = { asOf: d("2025-05-20"), inception: d("2025-04-01") };
    expect(periodRange("1M", young)).toMatchObject({ start: "2025-04-20", clampedToInception: false });
    expect(periodRange("3M", young)).toMatchObject({ start: "2025-04-01", clampedToInception: true });
    expect(periodRange("YTD", young)).toMatchObject({ start: "2025-04-01", clampedToInception: true });
    expect(periodRange("1Y", young)).toMatchObject({ start: "2025-04-01", clampedToInception: true });
    expect(periodRange("ALL", young)).toMatchObject({ start: "2025-04-01", clampedToInception: false });
  });

  it("refuses an inception after the as-of date", () => {
    expect(() => periodRange("1M", { asOf: d("2025-01-01"), inception: d("2025-02-01") })).toThrow(InvalidDateError);
  });

  it("recognises period codes", () => {
    expect(PERIOD_CODES).toEqual(["1M", "3M", "YTD", "1Y", "ALL"]);
    expect(isPeriodCode("YTD")).toBe(true);
    expect(isPeriodCode("5Y")).toBe(false);
  });
});
