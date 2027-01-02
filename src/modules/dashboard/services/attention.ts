import { companyHref, explainTradeHref } from "@/lib/company-links";
import type { DailyDigest } from "@/core/automations";
import type { UnexplainedTrade } from "@/core/db/repositories/journal";
import type { SecurityRow } from "@/core/db/repositories/securities";
import { currency, daysBetween, missingLedgerEntries, plainDate, type Decimal, type PlainDate, type ReportedAction } from "@/core/finance";
import { closesMissed, STALE_AFTER_CLOSES } from "@/core/marketdata/market-days";
import { belowRequiredText, ruleText, type PortfolioRule, type PortfolioRules, type PortfolioSnapshot } from "@/core/portfolio";
import { sentence } from "@/core/research/waiting";
import { fullDate, shortDate } from "@/lib/ui/dates";

/** The market whose trading days a holding's price follows: Orion holds ASX (AUD) and US (USD) shares. */
const marketOf = (security: SecurityRow | undefined) => (security?.currency === "USD" ? "NYSE" : "ASX");

/** What ollie is asked to do. "Check" rows are about Orion's own data and jobs. */
export type AttentionTag = "Decide" | "Fix" | "Read" | "Update" | "Check";

export interface AttentionItem {
  kind: "ledger" | "act-now" | "thesis-broken" | "policy" | "drafts" | "missing-entry" | "alerts" | "review-due" | "no-price" | "stale-price" | "data-quality" | "job-health" | "found" | "new-pick" | "trade-reasons" | "below-required";
  tag: AttentionTag;
  /** The thing itself, in a few plain words. */
  title: string;
  /** Why it is here and what to do about it. */
  detail: string;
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
    const what = t ? `the ${t.type}${t.securityId ? ` of ${label(snapshot.securities, t.securityId)}` : ""} on ${fullDate(t.tradeDate)}` : "a transaction";
    items.push({
      kind: "ledger",
      tag: "Fix",
      title: `A trade in ${a.account.name} doesn't add up`,
      detail: `Its holdings cannot be worked out because of ${what} (${a.problem.message}).`,
      href: "/portfolio/trades",
    });
  }

  const missing = new Set<string>();
  const stale = new Map<string, PlainDate>();
  for (const a of snapshot.accounts) {
    for (const h of a.valuation?.holdings ?? []) {
      if (h.price === null) missing.add(h.securityId);
      else if (closesMissed(marketOf(snapshot.securities.get(h.securityId)), h.price.date, snapshot.asOf) >= STALE_AFTER_CLOSES) stale.set(h.securityId, h.price.date);
    }
  }
  const tickers = (ids: Iterable<string>) => [...ids].map((id) => label(snapshot.securities, id)).sort();
  if (missing.size > 0) {
    const list = tickers(missing);
    items.push({
      kind: "no-price",
      tag: "Check",
      title: `No price yet for ${list.join(", ")}`,
      detail: `Left out of your portfolio value until ${list.length === 1 ? "its price arrives" : "their prices arrive"} overnight.`,
      href: "/portfolio",
    });
  }
  for (const [id, date] of [...stale].sort((x, y) => label(snapshot.securities, x[0]).localeCompare(label(snapshot.securities, y[0])))) {
    items.push({
      kind: "stale-price",
      tag: "Check",
      title: `${label(snapshot.securities, id)}'s price has stopped updating`,
      detail: `The last one is from ${shortDate(date, snapshot.asOf)}, ${daysBetween(date, snapshot.asOf)} days ago.`,
      href: "/portfolio",
    });
  }
  return items;
}

/** One item per security whose current thesis has a broken pillar (issue #191), by code. */
export function brokenThesisItems(broken: readonly { securityId: string; ticker: string; pillars: readonly string[] }[]): AttentionItem[] {
  return [...broken]
    .sort((a, b) => a.ticker.localeCompare(b.ticker))
    .map((b) => ({
      kind: "thesis-broken" as const,
      tag: "Decide" as const,
      title: `A reason for owning ${b.ticker} has failed`,
      detail: `${b.pillars.join("; ")}. Decide whether the case still holds.`,
      href: companyHref(b.securityId, "thesis"),
    }));
}

const OVER_LIMIT: Record<PortfolioRule["result"]["rule"], string> = {
  max_position: "One holding is over your size limit",
  max_moves_together: "Holdings that move together are over your size limit",
  max_sector: "One sector is over your limit",
  max_speculative: "Speculative holdings are over your limit",
};

/** One item per investment policy limit the portfolio is over (issue #236). */
export function policyItems(rules: PortfolioRules): AttentionItem[] {
  if (rules.status !== "checked") return [];
  return rules.rules
    .filter((r) => r.level === "over")
    .map((r) => ({
      kind: "policy" as const,
      tag: "Decide" as const,
      title: OVER_LIMIT[r.result.rule],
      detail: `${ruleText(r)}${rules.suggested ? " (Orion's suggested policy)" : ""}.`,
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
      else items.push({
          kind: "missing-entry",
          tag: "Update",
          title: `Record the ${code} share split`,
          detail: `${a.account.name} held ${m.unitsHeld.toString()} units on ${shortDate(m.action.exDate, snapshot.asOf)}, and the split is not recorded.`,
          href: "/portfolio/trades",
        });
    }
    // One line for them all: Income lists each one and records them with one button (D-061).
    if (dividends.size > 0) {
      const count = [...dividends.values()].reduce((sum, n) => sum + n, 0);
      const which = [...dividends].sort(([x], [y]) => x.localeCompare(y)).map(([code, n]) => `${code} ${n}`);
      items.push({
        kind: "missing-entry",
        tag: "Update",
        title: count === 1 ? "Record a dividend you were paid" : `Record ${count} dividends you were paid`,
        detail: `${which.join(", ")} in ${a.account.name}. One button records ${count === 1 ? "it" : "them all"}.`,
        href: "/portfolio/income#missing-dividends",
      });
    }
  }
  return items;
}

/** Alerts that ask for ollie (D-041): one row for each to act on now, one for all those to read. */
export function alertItems(digest: Pick<DailyDigest, "actNow" | "reviewToday">): AttentionItem[] {
  const items: AttentionItem[] = digest.actNow.map((a) => ({ kind: "act-now", tag: "Decide", title: a.title, detail: a.reason, href: "/digest" }));
  const [first, ...rest] = digest.reviewToday;
  if (first) {
    items.push(
      rest.length === 0
        ? { kind: "alerts", tag: "Read", title: first.title, detail: first.reason, href: "/digest" }
        : { kind: "alerts", tag: "Read", title: `${rest.length + 1} alerts to read`, detail: `${digest.reviewToday.slice(0, 3).map((a) => a.title).join("; ")}${rest.length > 2 ? "; and more" : ""}.`, href: "/digest" },
    );
  }
  return items;
}

/** Everything Claude prepared that waits for a yes, as one row: the Waiting for you screen takes one press for each. */
export function approvalItems(parts: readonly string[]): AttentionItem[] {
  if (parts.length === 0) return [];
  return [{ kind: "drafts", tag: "Decide", title: "Accept what Claude prepared", detail: `${sentence(parts)} One press for each.`, href: "/research/waiting" }];
}

/** How long Today points at a company that has just become a pick. */
export const NEW_PICK_DAYS = 7;

/** One row per company that became one of Orion's picks in the last week, so it is seen while the price still holds. */
export function newPickItems(picks: readonly { readonly securityId: string; readonly name: string; readonly score: Decimal; readonly since: string | null }[], today: PlainDate): AttentionItem[] {
  return picks
    .filter((p) => p.since !== null && daysBetween(plainDate(p.since.slice(0, 10)), today) <= NEW_PICK_DAYS)
    .map((p) => ({
      kind: "new-pick" as const,
      tag: "Decide" as const,
      title: `${p.name} is now one of Orion's picks`,
      detail: `It scores ${p.score.toFixed(0)} out of 100 as an opportunity since ${shortDate(plainDate(p.since!.slice(0, 10)), today)}. Read the case for and against before you decide.`,
      href: companyHref(p.securityId, "scores"),
    }));
}

/** How long Today points at companies Orion has just found. */
export const FOUND_SHOWN_DAYS = 14;

/** Companies Orion's search has just found, until ollie says which to research next (or two weeks pass). Research goes in Orion's order meanwhile. */
export function foundItems(found: readonly { readonly name: string; readonly stage: string | null; readonly foundByOrion: boolean; readonly foundOn: string }[], today: PlainDate): AttentionItem[] {
  if (found.some((c) => c.stage === "triaged")) return [];
  const fresh = found.filter((c) => c.foundByOrion && c.stage === "spotted" && daysBetween(plainDate(c.foundOn), today) <= FOUND_SHOWN_DAYS);
  if (fresh.length === 0) return [];
  const names = fresh.slice(0, 3).map((c) => c.name);
  return [
    {
      kind: "found",
      tag: "Decide",
      title: fresh.length === 1 ? `Orion found a new company: ${names[0]}` : `Orion found ${fresh.length} new companies`,
      detail: `${fresh.length === 1 ? "" : `${names.join(", ")}${fresh.length > 3 ? " and more" : ""}. `}Pick ${fresh.length === 1 ? "whether to research it" : "which to research first"}.`,
      href: "/research/discover#found-by-orion",
    },
  ];
}

/** CommSec trades read from Gmail that only count once ollie adds them. */
export function tradeItems(waiting: number): AttentionItem[] {
  if (waiting === 0) return [];
  return [
    {
      kind: "drafts",
      tag: "Update",
      title: waiting === 1 ? "A CommSec trade to add" : `${waiting} CommSec trades to add`,
      detail: "Orion read them from your Gmail. Add them so your portfolio is right.",
      href: "/portfolio/trades",
    },
  ];
}

/** Companies held that are expected to return less than required (D-207): a question with an answer to write down, not an instruction to sell. */
export function belowRequiredItems(rules: PortfolioRules, today: PlainDate): AttentionItem[] {
  if (rules.status !== "checked") return [];
  return rules.belowRequired.map((b) => ({
    kind: "below-required" as const,
    tag: "Decide" as const,
    title: `Is ${b.label} still worth keeping?`,
    detail: `${belowRequiredText(b, rules.suggested)} Write down why you keep it, or what you will do.`,
    href: explainTradeHref(b.securityId, "hold", today),
  }));
}

/** How long after a trade Today still asks for its reasons. */
export const ASK_REASONS_DAYS = 60;

/** A trade with no reasons written down, one row for each company and side (D-203). Hindsight sets in fast, so it is asked while the trade is fresh. */
export function tradeReasonItems(trades: readonly UnexplainedTrade[], today: PlainDate): AttentionItem[] {
  const newest = new Map<string, UnexplainedTrade>();
  for (const t of trades) {
    const key = `${t.securityId}:${t.action}`;
    if (!newest.has(key) && daysBetween(plainDate(t.tradeDate), today) <= ASK_REASONS_DAYS) newest.set(key, t);
  }
  return [...newest.values()].map((t) => ({
    kind: "trade-reasons" as const,
    tag: "Update" as const,
    title: `Why did you ${t.action} ${t.ticker}?`,
    detail: `You ${t.action === "buy" ? "bought" : "sold"} on ${shortDate(plainDate(t.tradeDate), today)} and wrote no reason. A sentence now lets you check later whether you were right.`,
    href: explainTradeHref(t.securityId, t.action, t.tradeDate),
  }));
}
