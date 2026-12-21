import { describe, expect, it } from "vitest";
import { AutomationConfigError, ruleFor, validateConfig } from "./config";

describe("automation configs", () => {
  it("turns typed percentages into fractions", () => {
    const move = ruleFor("price_move", { thresholdPercent: "7.5", lookbackDays: "5" });
    expect(move).toMatchObject({ kind: "price_move", lookbackDays: 5 });
    if (move.kind === "price_move") expect(move.threshold.toString()).toBe("0.075");
    const mos = ruleFor("margin_of_safety", { minMarginPercent: "30" });
    if (mos.kind === "margin_of_safety") expect(mos.minMargin.toString()).toBe("0.3");
  });

  it("reads the margin-of-safety basis, defaulting older rules to intrinsic value", () => {
    expect(validateConfig("margin_of_safety", { minMarginPercent: "25" })).toEqual({ minMarginPercent: "25", basis: "intrinsic_value" });
    const rule = ruleFor("margin_of_safety", { minMarginPercent: "0", basis: "buy_below" });
    expect(rule.kind === "margin_of_safety" && [rule.basis, rule.minMargin.toString()]).toEqual(["buy_below", "0"]);
    expect(() => validateConfig("margin_of_safety", { minMarginPercent: "0", basis: "target" })).toThrow(/intrinsic value or the buy-below price/);
  });

  it("normalises currencies and keeps levels as exact strings", () => {
    expect(validateConfig("price_threshold", { direction: "below", level: "0.045", currency: "aud" })).toEqual({ direction: "below", level: "0.045", currency: "AUD" });
  });

  it("rejects bad input with plain messages", () => {
    expect(() => ruleFor("price_threshold", { direction: "above", level: "1,000", currency: "AUD" })).toThrow(/plain number/);
    expect(() => ruleFor("price_threshold", { direction: "above", level: "0", currency: "AUD" })).toThrow(/above zero/);
    expect(() => ruleFor("price_threshold", { direction: "above", level: "1", currency: "XYZ" })).toThrow(/Unknown currency/);
    expect(() => ruleFor("price_move", { thresholdPercent: "0", lookbackDays: 1 })).toThrow(AutomationConfigError);
    expect(() => ruleFor("price_move", { thresholdPercent: "5", lookbackDays: 0 })).toThrow(AutomationConfigError);
    expect(() => ruleFor("margin_of_safety", { minMarginPercent: "100" })).toThrow(/below 100%/);
    expect(() => validateConfig("portfolio_summary", { extra: 1 })).toThrow(AutomationConfigError);
  });
});
