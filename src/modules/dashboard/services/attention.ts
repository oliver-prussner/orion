import { companyHref } from "@/lib/company-links";
import type { DailyDigest } from "@/core/automations";
import type { SecurityRow } from "@/core/db/repositories/securities";
import { currency, daysBetween, missingLedgerEntries, plainDate, type Decimal, type PlainDate, type ReportedAction } from "@/core/finance";
import { closesMissed, STALE_AFTER_CLOSES } from "@/core/marketdata/market-days";
import { ruleText, type PortfolioRule, type PortfolioRules, type PortfolioSnapshot } from "@/core/portfolio";
import { shortDate } from "@/lib/ui/dates";

/** The market whose trading days a holding's price follows: Orion holds ASX (AUD) and US (USD) shares. */
const marketOf = (security: SecurityRow | undefined) => (security?.currency === "USD" ? "NYSE" : "ASX");

/** What ollie is asked to do. "Check" rows are about Orion's own data and jobs. */
export type AttentionTag = "Decide" | "Fix" | "Read" | "Update" | "Check";

export interface AttentionItem {
  kind: "ledger" | "act-now" | "thesis-broken" | "policy" | "drafts" | "missing-entry" | "alerts" | "review-due" | "no-price" | "stale-price" | "data-quality" | "job-health" | "found" | "new-pick";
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
    const what = t ? `the ${t.type}${t.securityId ? ` of ${label(snapshot.securities, t.securityId)}` : ""} on ${t.tradeDate}` : "a transaction";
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

/** New companies whose whole case is ready (D-071), and news Claude thinks changes nothing (D-068). Each needs one press. */
export function readyItems(waiting: { readonly newCompanies: readonly string[]; readonly newsChecks: readonly string[] }): AttentionItem[] {
  const items: AttentionItem[] = [];
  const { newCompanies: companies, newsChecks: news } = waiting;
  if (companies.length > 0) {
    items.push({
      kind: "drafts",
      tag: "Decide",
      title: companies.length === 1 ? `${companies[0]} is a new company ready for you` : `${companies.length} new companies are ready for you`,
      detail: `${companies.length === 1 ? "" : `${companies.join(", ")}. `}Read the case for and against, then decide.`,
      href: "/research/discover#ready-cases",
    });
  }
  if (news.length > 0) {
    items.push({
      kind: "drafts",
      tag: "Decide",
      title: news.length === 1 ? `Does the news on ${news[0]} change anything?` : `Does the news on ${news.length} companies change anything?`,
      detail: `${news.length === 1 ? "" : `${news.join(", ")}. `}Claude read it and thinks not. Agree, or have the research redone.`,
      href: "/research#needs-re-research",
    });
  }
  return items;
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

/** Trades and drafts that only count once ollie accepts them. */
export function draftItems(waiting: { readonly trades: number; readonly theses: readonly string[]; readonly scores: number; readonly research: readonly { readonly ticker: string; readonly versionId: string }[] }): AttentionItem[] {
  const items: AttentionItem[] = [];
  if (waiting.trades > 0) {
    items.push({
      kind: "drafts",
      tag: "Update",
      title: waiting.trades === 1 ? "A CommSec trade to add" : `${waiting.trades} CommSec trades to add`,
      detail: "Orion read them from your Gmail. Add them so your portfolio is right.",
      href: "/portfolio/trades",
    });
  }
  if (waiting.theses.length > 0) {
    items.push({
      kind: "drafts",
      tag: "Decide",
      title: waiting.theses.length === 1 ? `Your reasons for ${waiting.theses[0]} are drafted` : `${waiting.theses.length} sets of reasons to own are drafted`,
      detail: `${waiting.theses.length === 1 ? "" : `${waiting.theses.join(", ")}. `}Read and save ${waiting.theses.length === 1 ? "them" : "the ones you agree with"}, so Orion can warn you when one fails.`,
      href: "/research#thesis-drafts",
    });
  }
  if (waiting.scores > 0) {
    items.push({
      kind: "drafts",
      tag: "Decide",
      title: waiting.scores === 1 ? "One proposed score to accept" : `${waiting.scores} proposed scores to accept`,
      detail: "Orion's picks only use scores you have saved.",
      href: "/research#score-drafts",
    });
  }
  const [first] = waiting.research;
  if (first) {
    const one = waiting.research.length === 1;
    items.push({
      kind: "drafts",
      tag: "Read",
      title: one ? `New research on ${first.ticker} to read and publish` : `${waiting.research.length} research reports to read and publish`,
      detail: one ? "It is a draft until you publish it." : `${waiting.research.map((r) => r.ticker).join(", ")}. Drafts until you publish them.`,
      href: one ? `/research/${first.versionId}` : "/research",
    });
  }
  return items;
}
