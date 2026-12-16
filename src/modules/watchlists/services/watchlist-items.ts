import { z } from "zod";
import type { SecurityMasterRepository } from "@/core/db/repositories/securities";
import { sydneyDate, type WatchlistItemView, type WatchlistsRepository } from "@/core/db/repositories/watchlists";
import { priceChange, type Decimal } from "@/core/finance";

/** A problem with what the user typed, shown to them as it is. */
export class WatchlistInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WatchlistInputError";
  }
}

export const AddItemInput = z.object({
  watchlistId: z.uuid(),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,6}$/, "Use the ASX code, e.g. BHP."),
  securityName: z.string().trim().max(120, "Use at most 120 characters for the name.").optional(),
  note: z.string().trim().max(500, "Keep the note to 500 characters.").optional(),
});
export type AddItemInput = z.infer<typeof AddItemInput>;

export interface WatchlistDeps {
  watchlists: WatchlistsRepository;
  securities: SecurityMasterRepository;
}

/**
 * Adds an ASX security to a watchlist. A code Orion has not seen yet needs the
 * company name, and is then added to the security master with that name
 * (marked as provisional in the audit context) so research, valuation and the
 * portfolio all share the same record.
 */
export async function addToWatchlist(deps: WatchlistDeps, userId: string, input: AddItemInput) {
  const found = await deps.securities.findActive("ASX", [input.code]);
  let security = found.get(input.code);
  if (!security) {
    if (!input.securityName) {
      throw new WatchlistInputError(`${input.code} is not in Orion yet. Add the company name and Orion will create it.`);
    }
    security = await deps.securities.ensure(
      {
        exchangeCode: "ASX",
        ticker: input.code,
        name: input.securityName,
        type: /\bETF\b/i.test(input.securityName) ? "etf" : "stock",
        currency: "AUD",
      },
      userId,
      "watchlist: provisional name typed by the user",
    );
  }
  const current = await deps.watchlists.listItems(input.watchlistId);
  if (current.some((v) => v.security.id === security.id)) {
    throw new WatchlistInputError(`${input.code} is already on this watchlist.`);
  }
  const item = await deps.watchlists.addItem({ watchlistId: input.watchlistId, securityId: security.id, note: input.note || null });
  return { item, security };
}

/** What one watchlist row shows. Prices stay as stored strings; changes are computed in the finance library. */
export interface WatchlistRowView {
  itemId: string;
  securityId: string;
  ticker: string;
  name: string;
  exchangeCode: string;
  addedOn: string;
  note: string | null;
  /** null: no price stored yet ("pending"). */
  lastClose: { close: string; date: string; currency: string; provider: string } | null;
  /** Price move since the last close on or before the day it was added; null when either close is missing. */
  sinceAdded: { fraction: Decimal; fromDate: string } | null;
}

export function watchlistRows(items: readonly WatchlistItemView[]): WatchlistRowView[] {
  return items.map((v) => {
    const from = v.closeWhenAdded;
    const to = v.latestClose;
    const comparable = from && to && from.currency === to.currency && !/^0*\.?0*$/.test(from.close);
    return {
      itemId: v.item.id,
      securityId: v.security.id,
      ticker: v.security.ticker,
      name: v.security.name,
      exchangeCode: v.exchangeCode,
      addedOn: sydneyDate(v.item.createdAt),
      note: v.item.note,
      lastClose: to,
      sinceAdded: comparable ? { fraction: priceChange(from.close, to.close).fraction, fromDate: from.date } : null,
    };
  });
}
