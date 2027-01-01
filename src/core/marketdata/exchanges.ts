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
  TSXV: "CAD",
  NZX: "NZD",
  SGX: "SGD",
  XETRA: "EUR",
  EURONEXT: "EUR",
  TSE: "JPY",
  STO: "SEK",
  HEL: "EUR",
} as const;

export type ListingExchange = keyof typeof LISTING_EXCHANGES;

export const LISTING_EXCHANGE_CODES = Object.keys(LISTING_EXCHANGES) as [ListingExchange, ...ListingExchange[]];

/** Other names writers use for these exchanges, from data sites and brokers. AIM is London's market for smaller companies. */
const EXCHANGE_ALIASES: Readonly<Record<string, ListingExchange>> = { AIM: "LSE", LON: "LSE", ETR: "XETRA", EPA: "EURONEXT", AMS: "EURONEXT", EBR: "EURONEXT", ELI: "EURONEXT", NZE: "NZX", HKG: "HKEX", TYO: "TSE", CVE: "TSXV" };

/** "AIM:WJG" as Orion writes it, "LSE:WJG"; anything else comes back in capitals. */
export function ownListing(security: string): string {
  const text = security.trim().toUpperCase();
  const at = text.indexOf(":");
  const exchange = text.slice(0, Math.max(at, 0));
  return Object.hasOwn(EXCHANGE_ALIASES, exchange) ? `${EXCHANGE_ALIASES[exchange]}${text.slice(at)}` : text;
}

export const FOLLOWED_EXCHANGES = ["ASX", "NASDAQ", "NYSE"] as const;

/** Whether Orion collects prices for this exchange by itself. */
export const isFollowedExchange = (exchange: string): boolean => (FOLLOWED_EXCHANGES as readonly string[]).includes(exchange);

/** Followed exchanges plus those whose daily closes EODHD's free plan has as well (D-167); the rest have no source yet. */
export const PRICED_EXCHANGES = [...FOLLOWED_EXCHANGES, "LSE", "TSX", "TSXV", "XETRA", "STO", "HEL"] as const;

/** Exchanges Orion reads prices for without following their companies' news or accounts. */
export const PRICED_ABROAD: readonly string[] = PRICED_EXCHANGES.filter((e) => !isFollowedExchange(e));

/**
 * The currency a listing trades in, when a look at it is in another (D-179):
 * that look's price can be from its shares in another country. London has
 * dollar and euro lines of its own, and Toronto marks a dollar line with .U.
 */
export function listingCurrency(exchange: ListingExchange, ticker: string, lookCurrency: string): string {
  if (exchange === "LSE") return lookCurrency;
  return (exchange === "TSX" || exchange === "TSXV") && ticker.endsWith(".U") ? "USD" : LISTING_EXCHANGES[exchange];
}

/** What a writer must know about a company on an exchange Orion does not follow; empty for the others. */
export function listingNote(exchange: ListingExchange): string {
  if (isFollowedExchange(exchange)) return "";
  const pence = exchange === "LSE" ? " London shares are quoted in pence: give every price and value a share in pounds, so 250p is 2.50." : "";
  const collects = PRICED_ABROAD.includes(exchange)
    ? `Orion collects no accounts or announcements for ${exchange} companies, and reads their price only once a valuation or first look has given one to check it against.`
    : `Orion collects no prices, accounts or announcements for ${exchange} companies.`;
  return `${collects} Look up the share price yourself and give its date and source, and read the accounts in the company's own reports.${pence}`;
}
