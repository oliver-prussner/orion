import { z } from "zod";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { universeRepository } from "@/core/db/repositories/universe";
import { dateInTimeZone } from "@/core/finance";
import { FOLLOWED_EXCHANGES, LISTING_EXCHANGE_CODES, ownListing } from "@/core/marketdata/exchanges";
import { universeListing } from "@/core/research/universe-listing";
import type { ToolContext } from "./types";

/** ollie's day. */
export const today = (ctx: ToolContext) => dateInTimeZone(ctx.now, "Australia/Sydney");

/** A company named by exchange and code. */
export const Listing = z.string().overwrite(ownListing).regex(new RegExp(`^(${LISTING_EXCHANGE_CODES.join("|")}):[A-Z0-9][A-Z0-9.-]{0,11}$`), `Give the exchange too: "ASX:WA1", "NASDAQ:MSFT" or "LSE:JZCP". Exchanges: ${LISTING_EXCHANGE_CODES.join(", ")}.`);

/** Names of listings, from the companies Orion holds, else from SEC's list. */
export async function listingNames(ctx: ToolContext, listings: readonly string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const master = securityMasterRepository(ctx.db);
  for (const exchange of FOLLOWED_EXCHANGES) {
    const tickers = [...new Set(listings.filter((l) => l.startsWith(`${exchange}:`)).map((l) => l.slice(exchange.length + 1)))];
    for (const [ticker, s] of await master.findActive(exchange, tickers)) names.set(`${exchange}:${ticker}`, s.name);
    if (exchange === "ASX") continue;
    for (const ticker of tickers.filter((t) => !names.has(`${exchange}:${t}`))) {
      const company = (await universeRepository(ctx.db).searchListed(ticker, 5)).find((c) => {
        const listing = universeListing(c);
        return listing?.exchangeCode === exchange && listing.ticker === ticker;
      });
      if (company) names.set(`${exchange}:${ticker}`, company.name);
    }
  }
  return names;
}
