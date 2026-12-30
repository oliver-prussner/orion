/**
 * The exchanges a company in Orion may be listed on (D-166), each with the
 * currency its shares usually trade in. Prices, accounts and announcements are
 * collected only for the followed ones; the rest hold research, valuations and
 * bear cases whose figures the writer looked up.
 */
export const LISTING_EXCHANGES = {
  ASX: "AUD",
  NASDAQ: "USD",
  NYSE: "USD",
  OTC: "USD",
  LSE: "GBP",
  HKEX: "HKD",
  TSX: "CAD",
  NZX: "NZD",
  SGX: "SGD",
  XETRA: "EUR",
  EURONEXT: "EUR",
  TSE: "JPY",
} as const;

export type ListingExchange = keyof typeof LISTING_EXCHANGES;

export const LISTING_EXCHANGE_CODES = Object.keys(LISTING_EXCHANGES) as [ListingExchange, ...ListingExchange[]];

export const FOLLOWED_EXCHANGES = ["ASX", "NASDAQ", "NYSE"] as const;

/** Whether Orion collects prices for this exchange by itself. */
export const isFollowedExchange = (exchange: string): boolean => (FOLLOWED_EXCHANGES as readonly string[]).includes(exchange);

/** What a writer must know about a company on an exchange Orion does not follow; empty for the others. */
export function listingNote(exchange: ListingExchange): string {
  if (isFollowedExchange(exchange)) return "";
  const pence = exchange === "LSE" ? " London shares are quoted in pence: give every price and value a share in pounds, so 250p is 2.50." : "";
  return `Orion collects no prices, accounts or announcements for ${exchange} companies. Look up the share price yourself and give its date and source, and read the accounts in the company's own reports.${pence}`;
}
