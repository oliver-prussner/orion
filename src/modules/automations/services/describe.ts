import type { AutomationRow } from "@/core/db/repositories/automations";
import { exactPriceText, toDecimal } from "@/core/finance";

/** One-line description of an automation's rule, in plain words. */
export function describeRule(a: Pick<AutomationRow, "kind" | "config">): string {
  const c = a.config as Record<string, string | number | boolean | undefined>;
  switch (a.kind) {
    case "price_threshold":
      return `Close ${c.direction === "below" ? "at or below" : "at or above"} ${exactPriceText(toDecimal(String(c.level)), String(c.currency ?? "AUD"))}`;
    case "price_move":
      return `Move of ${c.thresholdPercent}% or more over ${c.lookbackDays === 1 ? "1 day" : `${c.lookbackDays} days`}`;
    case "margin_of_safety":
      if (c.basis === "buy_below") return Number(c.minMarginPercent) === 0 ? "Price at or below the buy-below price" : `Price ${c.minMarginPercent}% or more below the buy-below price`;
      return `Price ${c.minMarginPercent}% or more below your valuation`;
    case "portfolio_summary":
      return "Portfolio value, change since the previous close and biggest movers";
    case "events":
      return `${c.materialOnly === true || c.materialOnly === "true" ? "Big news" : "News"} (announcements, filings) in the last ${c.lookbackDays} day${Number(c.lookbackDays) === 1 ? "" : "s"}`;
    case "thesis_broken":
      return "One of your reasons stops holding";
    case "catalyst_reminder":
      return Number(c.daysBefore) === 0 ? "Calendar events on the day" : `Calendar events up to ${c.daysBefore} day${Number(c.daysBefore) === 1 ? "" : "s"} ahead`;
    case "bias_review":
      return "Bias checks on companies with your reasons or decisions";
    case "risk_signals":
      return "Risk signals: big news (takeovers, raisings, forecasts, results), research review due, aged research evidence, over the policy limit, short position rising, insiders or directors selling, results within 7 days, late reports, auditor changes, withdrawn accounts, class actions, news at quiet times, news at linked companies, a company becoming one of Orion's picks";
  }
}

const SYDNEY = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium", timeStyle: "short" });

/** A timestamp in ollie's time zone, e.g. "16 Dec 2026, 9:01 am". */
export function sydneyTime(at: Date): string {
  return SYDNEY.format(at);
}
