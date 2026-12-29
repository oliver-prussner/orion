import { describe, expect, it } from "vitest";
import {
  AlertRuleError,
  evaluateMarginOfSafety,
  evaluatePriceMove,
  evaluatePriceThreshold,
  formatPercent,
  meetsMateriality,
  newlyFired,
  type CloseObservation,
  type RuleStatus,
} from "./alert-rules";
import { plainDate } from "./dates";
import { toDecimal } from "./decimal";

// Made-up prices; every expected value below is worked by hand in the comments.
const c = (date: string, close: string, currency: "AUD" | "USD" = "AUD"): CloseObservation => ({
  date: plainDate(date),
  close: toDecimal(close),
  currency,
  provider: "test",
});

describe("formatPercent", () => {
  it("shows one decimal, rounding half up", () => {
    expect(formatPercent(toDecimal("0.05"))).toBe("5.0%");
    expect(formatPercent(toDecimal("0.123456"))).toBe("12.3%");
    expect(formatPercent(toDecimal("-0.00005"))).toBe("0.0%");
  });
});

describe("evaluatePriceThreshold", () => {
  const above = { kind: "price_threshold", direction: "above", level: toDecimal("10"), currency: "AUD" } as const;
  const below = { ...above, direction: "below" } as const;

  it("fires at or above the level, with the distance (10.50 vs 10 = 5.00%)", () => {
    const r = evaluatePriceThreshold(above, c("2026-12-15", "10.50"));
    expect(r.status).toBe("fired");
    expect(r.materiality).toBe("notable");
    expect(r.figures.distance).toBe("0.05");
    expect(r.reason).toBe("Closed at $10.50 on 2026-12-15, above your level of $10.00 (5.0% above).");
    expect(evaluatePriceThreshold(above, c("2026-12-15", "10")).status).toBe("fired");
  });

  it("is clear below the level for an 'above' rule, and the reverse for 'below'", () => {
    expect(evaluatePriceThreshold(above, c("2026-12-15", "9.99")).status).toBe("clear");
    const r = evaluatePriceThreshold(below, c("2026-12-15", "9.20"));
    expect(r.status).toBe("fired");
    // (9.20 - 10) / 10 = -0.08
    expect(r.figures.distance).toBe("-0.08");
    expect(r.reason).toContain("(8.0% below)");
  });

  it("reports missing prices and refuses mixed currencies or a zero level", () => {
    expect(evaluatePriceThreshold(above, null).status).toBe("insufficient_data");
    expect(() => evaluatePriceThreshold(above, c("2026-12-15", "11", "USD"))).toThrow(AlertRuleError);
    expect(() => evaluatePriceThreshold({ ...above, level: toDecimal("0") }, c("2026-12-15", "1"))).toThrow(/above zero/);
  });
});

describe("evaluatePriceMove", () => {
  const rule = { kind: "price_move", threshold: toDecimal("0.05"), lookbackDays: 1 } as const;

  it("compares with the last close on or before the look-back date (weekend skipped)", () => {
    // Friday 11 Dec 2026 close 2.00, Monday 14 Dec 2.12. One day back from Monday is
    // Sunday 13 Dec, so the comparison is with Friday: 2.12 / 2.00 - 1 = 0.06.
    const r = evaluatePriceMove(rule, [c("2026-12-10", "1.90"), c("2026-12-11", "2.00"), c("2026-12-14", "2.12")]);
    expect(r.status).toBe("fired");
    expect(r.figures.change).toBe("0.06");
    expect(r.materiality).toBe("notable");
    expect(r.evidence.map((e) => e.date)).toEqual(["2026-12-11", "2026-12-14"]);
    expect(r.reason).toBe("Moved up 6.0% from $2.00 on 2026-12-11 to $2.12 on 2026-12-14, beyond your 5% threshold.");
  });

  it("marks a fall of twice the threshold or more as material (4.00 → 3.60 = -10%)", () => {
    const r = evaluatePriceMove(rule, [c("2026-12-14", "4.00"), c("2026-12-15", "3.60")]);
    expect(r.status).toBe("fired");
    expect(r.figures.change).toBe("-0.1");
    expect(r.materiality).toBe("material");
    expect(r.reason).toContain("Moved down 10.0%");
  });

  it("shows a second decimal when one would hide which side of the threshold a move is on (100 to 104.99 against 5%)", () => {
    const r = evaluatePriceMove({ kind: "price_move", threshold: toDecimal("0.05"), lookbackDays: 1 }, [c("2026-12-14", "100"), c("2026-12-15", "104.99")]);
    expect(r.reason).toBe("Moved up 4.99% from $100.00 on 2026-12-14 to $104.99 on 2026-12-15; your threshold is 5%.");
  });

  it("is clear for a smaller move (100 → 104.99 = 4.99%)", () => {
    const r = evaluatePriceMove(rule, [c("2026-12-14", "100"), c("2026-12-15", "104.99")]);
    expect(r.status).toBe("clear");
    expect(r.figures.change).toBe("0.0499");
  });

  it("uses longer look-backs (30 days: 15 Nov close 50 → 15 Dec close 40 = -20%)", () => {
    const r = evaluatePriceMove({ ...rule, lookbackDays: 30, threshold: toDecimal("0.15") }, [
      c("2026-11-14", "55"),
      c("2026-11-15", "50"),
      c("2026-11-20", "45"),
      c("2026-12-15", "40"),
    ]);
    expect(r.figures.startClose).toBe("50");
    expect(r.figures.change).toBe("-0.2");
    expect(r.materiality).toBe("notable"); // 20% is below 2 x 15% = 30%
  });

  it("reports insufficient data and rejects bad input", () => {
    expect(evaluatePriceMove(rule, []).status).toBe("insufficient_data");
    expect(evaluatePriceMove(rule, [c("2026-12-15", "1")]).reason).toBe("No stored close on or before 2026-12-14 to compare with.");
    expect(() => evaluatePriceMove(rule, [c("2026-12-15", "1"), c("2026-12-14", "1")])).toThrow(/date order/);
    expect(() => evaluatePriceMove({ ...rule, lookbackDays: 0 }, [])).toThrow(/Look-back/);
    expect(() => evaluatePriceMove({ ...rule, threshold: toDecimal("0") }, [])).toThrow(/above zero/);
  });
});

describe("evaluateMarginOfSafety", () => {
  const rule = { kind: "margin_of_safety", minMargin: toDecimal("0.25") } as const;
  const value = { perShare: toDecimal("8"), currency: "AUD", valuationVersionId: "v1", valuedOn: plainDate("2026-12-01") } as const;

  it("fires when the price is at least the margin below value ((8 - 6) / 8 = 25%)", () => {
    const r = evaluateMarginOfSafety(rule, c("2026-12-15", "6"), value);
    expect(r.status).toBe("fired");
    expect(r.figures.margin).toBe("0.25");
    expect(r.figures.valuationVersionId).toBe("v1");
    expect(r.reason).toBe(
      "Closed at $6.00 on 2026-12-15, 25.0% below your intrinsic value of $8.00 (valued 2026-12-01); your minimum margin is 25%.",
    );
  });

  it("says when news came out after the valuation (D-115)", () => {
    const r = evaluateMarginOfSafety(rule, c("2026-12-15", "6"), { ...value, newsSince: "2026-12-10: Guidance cut (made-up)" });
    expect(r.status).toBe("fired");
    expect(r.reason).toMatch(/minimum margin is 25%\. News came out after that valuation \(2026-12-10: Guidance cut \(made-up\)\), so the value may be out of date: read it before you act\.$/);
  });

  it("is clear with a smaller margin and shows a negative margin above value ((8 - 10) / 8 = -25%)", () => {
    expect(evaluateMarginOfSafety(rule, c("2026-12-15", "6.01"), value).status).toBe("clear");
    expect(evaluateMarginOfSafety(rule, c("2026-12-15", "10"), value).figures.margin).toBe("-0.25");
  });

  it("needs a valuation and a price in the same currency", () => {
    expect(evaluateMarginOfSafety(rule, c("2026-12-15", "6"), null).status).toBe("insufficient_data");
    expect(evaluateMarginOfSafety(rule, null, value).status).toBe("insufficient_data");
    expect(() => evaluateMarginOfSafety(rule, c("2026-12-15", "6", "USD"), value)).toThrow(AlertRuleError);
    expect(() => evaluateMarginOfSafety({ ...rule, minMargin: toDecimal("1") }, null, null)).toThrow(/100%/);
  });
});

describe("evaluateMarginOfSafety against the buy-below price", () => {
  const rule = { kind: "margin_of_safety", minMargin: toDecimal("0"), basis: "buy_below" } as const;
  const buyBelow = { perShare: toDecimal("9.20"), currency: "AUD", valuationVersionId: "v2", valuedOn: plainDate("2026-12-01") } as const;

  it("fires at or below the buy-below price with 0% and words it as such", () => {
    const r = evaluateMarginOfSafety(rule, c("2026-12-15", "9.20"), buyBelow);
    expect(r.status).toBe("fired");
    expect(r.figures).toMatchObject({ buyBelow: "9.2", margin: "0" });
    expect(r.figures.intrinsicValue).toBeUndefined();
    expect(r.reason).toBe("Closed at $9.20 on 2026-12-15, 0.0% below your buy-below price of $9.20 (valued 2026-12-01).");
  });

  it("says how far above the buy-below price the price is ((9.20 - 10.12) / 9.20 = -10%)", () => {
    const r = evaluateMarginOfSafety(rule, c("2026-12-15", "10.12"), buyBelow);
    expect(r.status).toBe("clear");
    expect(r.reason).toBe("Price is 10.0% above the buy-below price at $10.12 on 2026-12-15 against $9.20 (valued 2026-12-01).");
  });

  it("explains a missing buy-below price", () => {
    expect(evaluateMarginOfSafety(rule, c("2026-12-15", "9"), null).reason).toMatch(/No buy-below price yet/);
  });
});

describe("newlyFired", () => {
  it("alerts only on a change from not fired to fired", () => {
    const prev = new Map<string, RuleStatus>([
      ["a", "fired"],
      ["b", "clear"],
      ["c", "insufficient_data"],
    ]);
    const now = new Map<string, RuleStatus>([
      ["a", "fired"],
      ["b", "fired"],
      ["c", "fired"],
      ["d", "fired"],
      ["e", "clear"],
    ]);
    expect(newlyFired(prev, now)).toEqual(["b", "c", "d"]);
  });
});

describe("meetsMateriality", () => {
  it("orders info < notable < material", () => {
    expect(meetsMateriality("material", "notable")).toBe(true);
    expect(meetsMateriality("notable", "notable")).toBe(true);
    expect(meetsMateriality("info", "notable")).toBe(false);
  });
});
