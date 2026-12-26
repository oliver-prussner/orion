import type { SecurityRow } from "@/core/db/repositories/securities";
import { currency, daysBetween, missingLedgerEntries, type PlainDate, type ReportedAction } from "@/core/finance";
import { ruleText, type PortfolioRules, type PortfolioSnapshot } from "@/core/portfolio";

/** A close older than this many days (weekends and holidays included) is flagged as stale. */
export const STALE_PRICE_DAYS = 5;

export interface AttentionItem {
  kind: "ledger" | "thesis-broken" | "policy" | "missing-entry" | "no-price" | "stale-price" | "data-quality" | "review-due" | "digest" | "job-health";
  /** Plain-language description of what needs attention. */
  text: string;
  href: string;
}

function label(securities: ReadonlyMap<string, SecurityRow>, id: string): string {
  return securities.get(id)?.ticker ?? "an unknown security";
}

/**
 * What on the portfolio needs ollie's attention now, most serious first:
 * accounts whose holdings cannot be worked out, holdings with no price, and
 * prices that have stopped updating.
 */
export function attentionItems(snapshot: PortfolioSnapshot): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const a of snapshot.accounts) {
    if (!a.problem) continue;
    const t = a.problem.transaction;
    const what = t ? `the ${t.type}${t.securityId ? ` of ${label(snapshot.securities, t.securityId)}` : ""} on ${t.tradeDate}` : "a transaction";
    items.push({ kind: "ledger", text: `${a.account.name}: holdings cannot be worked out because of ${what} (${a.problem.message}).`, href: "/portfolio" });
  }

  const missing = new Set<string>();
  const stale = new Map<string, PlainDate>();
  for (const a of snapshot.accounts) {
    for (const h of a.valuation?.holdings ?? []) {
      if (h.price === null) missing.add(h.securityId);
      else if (daysBetween(h.price.date, snapshot.asOf) > STALE_PRICE_DAYS) stale.set(h.securityId, h.price.date);
    }
  }
  const tickers = (ids: Iterable<string>) => [...ids].map((id) => label(snapshot.securities, id)).sort();
  if (missing.size > 0) {
    const list = tickers(missing);
    items.push({
      kind: "no-price",
      text: `No price yet for ${list.join(", ")}, so ${list.length === 1 ? "it is" : "they are"} left out of the portfolio value. Prices arrive with the nightly price sync.`,
      href: "/portfolio",
    });
  }
  for (const [id, date] of [...stale].sort((x, y) => label(snapshot.securities, x[0]).localeCompare(label(snapshot.securities, y[0])))) {
    items.push({ kind: "stale-price", text: `${label(snapshot.securities, id)}: last price is from ${date}, ${daysBetween(date, snapshot.asOf)} days ago.`, href: "/portfolio" });
  }
  return items;
}

/** One item per security whose current thesis has a broken pillar (issue #191), by code. */
export function brokenThesisItems(broken: readonly { securityId: string; ticker: string; pillars: readonly string[] }[]): AttentionItem[] {
  return [...broken]
    .sort((a, b) => a.ticker.localeCompare(b.ticker))
    .map((b) => ({
      kind: "thesis-broken" as const,
      text: `${b.ticker}: thesis pillar broken (${b.pillars.join("; ")}). Check the kill criteria and decide whether the thesis still holds.`,
      href: `/research/security/${b.securityId}`,
    }));
}

/** One item per investment policy limit the portfolio is over (issue #236). */
export function policyItems(rules: PortfolioRules): AttentionItem[] {
  if (rules.status !== "checked") return [];
  return rules.rules
    .filter((r) => r.level === "over")
    .map((r) => ({
      kind: "policy" as const,
      text: `${ruleText(r)}${rules.suggested ? " (Orion's suggested policy)" : ""}.`,
      href: "/portfolio/policy",
    }));
}

/**
 * Dividends and splits the price provider reported for a security while an
 * account held it, with no matching transaction (issue #170). Accounts whose
 * ledger fails are left out: that problem is shown first.
 */
export function missingEntryItems(snapshot: PortfolioSnapshot, actions: readonly ReportedAction[]): AttentionItem[] {
  if (actions.length === 0) return [];
  const items: AttentionItem[] = [];
  for (const a of snapshot.accounts) {
    if (!a.ledger) continue;
    const dividends = new Map<string, number>();
    for (const m of missingLedgerEntries(currency(a.account.baseCurrency), a.events, actions, snapshot.asOf)) {
      const code = label(snapshot.securities, m.action.securityId);
      if (m.action.type === "dividend") dividends.set(code, (dividends.get(code) ?? 0) + 1);
      else items.push({ kind: "missing-entry", text: `${a.account.name}: no split recorded for ${code} (ex-date ${m.action.exDate}). You held ${m.unitsHeld.toString()} units.`, href: "/portfolio" });
    }
    // One line for them all: Income lists each one and records them with one button (D-061).
    if (dividends.size > 0) {
      const count = [...dividends.values()].reduce((sum, n) => sum + n, 0);
      const which = [...dividends].sort(([x], [y]) => x.localeCompare(y)).map(([code, n]) => `${code} ${n}`);
      items.push({
        kind: "missing-entry",
        text: `${a.account.name}: ${count} ${count === 1 ? "dividend" : "dividends"} paid on shares you held ${count === 1 ? "is" : "are"} not recorded (${which.join(", ")}). Check and record ${count === 1 ? "it" : "them"} on Income.`,
        href: "/portfolio/income#missing-dividends",
      });
    }
  }
  return items;
}
