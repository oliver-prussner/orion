import type { SecurityRow } from "@/core/db/repositories/securities";
import { daysBetween, type PlainDate } from "@/core/finance";
import type { PortfolioSnapshot } from "@/core/portfolio";

/** A close older than this many days (weekends and holidays included) is flagged as stale. */
export const STALE_PRICE_DAYS = 5;

export interface AttentionItem {
  kind: "ledger" | "no-price" | "stale-price" | "review-due";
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
