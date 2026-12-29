import { type AnyColumn, type SQL, sql } from "drizzle-orm";

/**
 * Orders name and ticker searches: the exact ticker, then tickers starting with
 * the words, then names starting with them, then names with a word starting
 * with them, then the rest ("stra" is inside every "Australia").
 * `escaped` is the query with %, _ and \ escaped for LIKE.
 */
export function matchRank(tickerColumn: AnyColumn, nameColumn: AnyColumn, ticker: string, escapedTicker: string, escaped: string): SQL {
  return sql`case
    when upper(${tickerColumn}) = upper(${ticker}) then 0
    when ${tickerColumn} ilike ${`${escapedTicker}%`} then 1
    when ${nameColumn} ilike ${`${escaped}%`} then 2
    when ${nameColumn} ilike ${`% ${escaped}%`} then 3
    else 4 end`;
}
