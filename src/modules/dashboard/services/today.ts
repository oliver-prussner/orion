import type { BriefingSecurity } from "@/core/briefing/weekly";
import type { OrionEvent } from "@/core/db/repositories/events";
import type { StoredClose } from "@/core/db/repositories/prices";
import { readableTitle, withoutRepeats } from "@/core/events/routine";
import { addDays, priceChange, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import type { AttentionItem } from "./attention";

/** Pure parts of the Today screen: the sentence at the top, the week's changes, and the distance to each buy price. */

export const WEEK_DAYS = 7;
/** A smaller move than this over the week is only shown next to news. */
export const WEEK_MOVE = "0.05";

export interface WeekChange {
  readonly securityId: string;
  readonly ticker: string;
  readonly name: string;
  readonly held: boolean;
  /** Price change over the week as a fraction; null without two closes to compare. */
  readonly move: Decimal | null;
  /** The most important announcement of the week, when there was one. */
  readonly news: { readonly title: string; readonly on: PlainDate; readonly more: number } | null;
}

/**
 * What changed in the last seven days for the companies ollie holds or watches:
 * one row per company with news that matters or a move of 5% or more. Routine
 * paperwork is left out. Holdings first, then important news, then the biggest moves.
 */
export function weekChanges(followed: readonly BriefingSecurity[], closes: readonly StoredClose[], events: readonly OrionEvent[], today: PlainDate): WeekChange[] {
  const from = addDays(today, -WEEK_DAYS);
  const lastBy = (id: string, date: PlainDate) => closes.reduce<StoredClose | null>((found, c) => (c.securityId === id && c.date <= date && (!found || c.date > found.date) ? c : found), null);
  const news = withoutRepeats(events)
    .filter((e) => e.status === "active" && e.materiality !== "info" && e.occurredOn > from && e.occurredOn <= today)
    .sort((a, b) => Number(b.materiality === "material") - Number(a.materiality === "material") || (a.occurredOn < b.occurredOn ? 1 : a.occurredOn > b.occurredOn ? -1 : 0));
  const rows = followed.flatMap((s) => {
    const start = lastBy(s.id, from);
    const end = lastBy(s.id, today);
    const move = start && end && end.date > start.date && start.currency === end.currency && start.close.isPositive() ? priceChange(start.close, end.close).fraction : null;
    const own = news.filter((e) => e.securities.some((x) => x.id === s.id));
    if (own.length === 0 && !move?.abs().greaterThanOrEqualTo(WEEK_MOVE)) return [];
    const top = own[0];
    return [
      {
        important: top?.materiality === "material",
        row: { securityId: s.id, ticker: s.code, name: s.name, held: s.held, move, news: top ? { title: readableTitle(top), on: top.occurredOn, more: own.length - 1 } : null },
      },
    ];
  });
  const size = (m: Decimal | null) => m?.abs() ?? toDecimal(0);
  return rows
    .sort((a, b) => Number(b.row.held) - Number(a.row.held) || Number(b.important) - Number(a.important) || size(b.row.move).comparedTo(size(a.row.move)) || a.row.ticker.localeCompare(b.row.ticker))
    .map((r) => r.row);
}

export interface BuyPrice {
  readonly securityId: string;
  readonly ticker: string;
  readonly name: string;
  readonly held: boolean;
  readonly currency: string;
  readonly buyBelow: Decimal;
  readonly price: Decimal;
  readonly priceDate: PlainDate;
  /** How far the price must fall to reach the buy price, as a fraction of today's price; null when it is there already. */
  readonly toFall: Decimal | null;
}

/** Companies with a buy price and a close in the same currency, the closest first. */
export function buyPrices(followed: readonly BriefingSecurity[], buyBelow: ReadonlyMap<string, { readonly price: Decimal; readonly currency: string }>, latest: ReadonlyMap<string, StoredClose>): BuyPrice[] {
  return followed
    .flatMap((s) => {
      const target = buyBelow.get(s.id);
      const close = latest.get(s.id);
      if (!target || !close || target.currency !== close.currency || !target.price.isPositive() || !close.close.isPositive()) return [];
      const change = priceChange(close.close, target.price).fraction;
      return [{ change, row: { securityId: s.id, ticker: s.code, name: s.name, held: s.held, currency: close.currency, buyBelow: target.price, price: close.close, priceDate: close.date, toFall: change.isNegative() ? change.abs() : null } }];
    })
    .sort((a, b) => b.change.comparedTo(a.change) || a.row.ticker.localeCompare(b.row.ticker))
    .map((r) => r.row);
}

const WORDS = ["Nothing", "One thing", "Two things", "Three things", "Four things", "Five things", "Six things", "Seven things", "Eight things", "Nine things"];

/** The answer to "what should I do today?" in one or two short sentences. */
export function todaySentence(attention: readonly AttentionItem[], prices: readonly BuyPrice[]): string {
  const n = attention.filter((a) => a.tag !== "Check").length;
  const first = n === 0 ? "Nothing needs you today." : `${WORDS[n] ?? `${n} things`} to look at.`;
  if (prices.length === 0) return first;
  const ready = prices.filter((p) => p.toFall === null).map((p) => p.ticker);
  if (ready.length === 0) return `${first} No company is at your buy price.`;
  const names = ready.length <= 3 ? ready.join(", ").replace(/, ([^,]*)$/, " and $1") : `${ready.length} companies`;
  return `${first} ${names} ${ready.length === 1 ? "is" : "are"} at or below your buy price.`;
}
