import { describe, expect, it } from "vitest";
import { AutomationFormError, parseAutomationForm } from "./automation-form";

function form(values: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

const base = { name: "XYZ above $2", target: "security", code: "xyz", schedule: "daily", minMateriality: "notable" };

describe("parseAutomationForm", () => {
  it("reads a price threshold on one ASX code", () => {
    const parsed = parseAutomationForm(form({ ...base, kind: "price_threshold", direction: "above", level: "2.05" }));
    expect(parsed.code).toBe("XYZ");
    expect(parsed.input).toMatchObject({ kind: "price_threshold", config: { direction: "above", level: "2.05", currency: "AUD" }, weekday: null, watchlistId: null });
  });

  it("reads a weekly price-move rule on a watchlist", () => {
    const parsed = parseAutomationForm(
      form({ ...base, target: "watchlist", watchlistId: "w1", kind: "price_move", thresholdPercent: "8", lookbackDays: "7", schedule: "weekly", weekday: "5" }),
    );
    expect(parsed.code).toBeNull();
    expect(parsed.input).toMatchObject({ watchlistId: "w1", weekday: 5, config: { thresholdPercent: "8", lookbackDays: 7 } });
  });

  it("reads a buy-below alert on a watchlist, and an older-style margin rule as intrinsic value", () => {
    const parsed = parseAutomationForm(form({ ...base, target: "watchlist", watchlistId: "w1", kind: "margin_of_safety", basis: "buy_below", minMarginPercent: "0" }));
    expect(parsed.input).toMatchObject({ kind: "margin_of_safety", config: { minMarginPercent: "0", basis: "buy_below" } });
    expect(parseAutomationForm(form({ ...base, kind: "margin_of_safety", minMarginPercent: "25" })).input.config).toEqual({ minMarginPercent: "25", basis: "intrinsic_value" });
  });

  it("explains what is missing", () => {
    expect(() => parseAutomationForm(form({ ...base, kind: "price_threshold", direction: "above" }))).toThrow(AutomationFormError);
    expect(() => parseAutomationForm(form({ ...base, code: "", kind: "margin_of_safety", minMarginPercent: "25" }))).toThrow("Enter the ASX code to watch.");
    expect(() => parseAutomationForm(form({ ...base, kind: "margin_of_safety", minMarginPercent: "25", schedule: "weekly" }))).toThrow(/day for a weekly/);
    expect(() => parseAutomationForm(form({ ...base, name: "", kind: "margin_of_safety", minMarginPercent: "25" }))).toThrow(/name/);
  });

  it("reads a portfolio summary for an account", () => {
    const parsed = parseAutomationForm(form({ ...base, kind: "portfolio_summary", target: "account", accountId: "a1", code: "", minMateriality: "info" }));
    expect(parsed.input).toMatchObject({ kind: "portfolio_summary", accountId: "a1", config: {}, watchlistId: null });
    expect(() => parseAutomationForm(form({ ...base, kind: "portfolio_summary" }))).toThrow(/for an account/);
    expect(() => parseAutomationForm(form({ ...base, kind: "price_move", target: "account", accountId: "a1" }))).toThrow(/not an account/);
  });

  it("reads a catalyst reminder over the whole calendar or one security", () => {
    expect(parseAutomationForm(form({ ...base, kind: "thesis_broken", target: "all", code: "" })).input).toMatchObject({ kind: "thesis_broken", config: {} });
    expect(parseAutomationForm(form({ ...base, kind: "events", target: "all", code: "", lookbackDays: "5", materialOnly: "on" })).input).toMatchObject({ kind: "events", config: { lookbackDays: 5, materialOnly: true } });
    const all = parseAutomationForm(form({ ...base, kind: "catalyst_reminder", target: "all", code: "", daysBefore: "7" }));
    expect(all.code).toBeNull();
    expect(all.input).toMatchObject({ kind: "catalyst_reminder", config: { daysBefore: 7 }, watchlistId: null, accountId: null });
    expect(parseAutomationForm(form({ ...base, kind: "catalyst_reminder", daysBefore: "0" })).code).toBe("XYZ");
    expect(() => parseAutomationForm(form({ ...base, kind: "catalyst_reminder", target: "all", daysBefore: "91" }))).toThrow(/0 to 90/);
    expect(() => parseAutomationForm(form({ ...base, kind: "price_move", target: "all", thresholdPercent: "5", lookbackDays: "1" }))).toThrow(/Only date reminders, your reasons, event and risk-signal alerts and bias reviews/);
    const review = parseAutomationForm(form({ ...base, kind: "bias_review", target: "all", code: "" }));
    expect(review.input).toMatchObject({ kind: "bias_review", config: {}, watchlistId: null, accountId: null });
  });
});
