import { z } from "zod";
import { compareDates, currency, isAfter, isBefore, plainDate, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { ProviderError } from "../errors";
import { fetchProviderText, type HttpOptions } from "../http";
import { fetchRawFirst, type RawResponseStore } from "../raw-store";
import type { DateRange, PriceBar, PriceProvider, ProviderResult, ProviderSymbol, RawResponse } from "../types";
import { validatePriceBars } from "../validation";

/**
 * Tiingo end-of-day prices (free account: personal and internal use only, no
 * redistribution; 500 different tickers a month). Used for the daily US closes
 * once ollie has a key (D-151), and by the discovery backtest to measure share returns (D-048): monthly closes adjusted for
 * dividends and splits, so a change in `adjClose` is a total return. The key
 * goes in a header, never in the URL or the stored request.
 */

export const TIINGO_PROVIDER_ID = "tiingo";
/** Past prices do not change; a stored response is reused for a year. */
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

export interface TiingoOptions extends HttpOptions {
  readonly apiKey: string;
  readonly store: RawResponseStore;
  readonly now?: () => Date;
}

export interface MonthlyClose {
  /** Last trading day of the month (or of the range). */
  readonly date: PlainDate;
  /** Close adjusted for dividends and splits. */
  readonly adjClose: Decimal;
}

const Row = z.object({ date: z.string().min(10), adjClose: z.union([z.number(), z.string()]).nullable() });

/** Tiingo writes class shares with a dash (BRK-B) where SEC writes a dot or dash. */
export function tiingoTicker(ticker: string): string {
  return ticker.trim().toUpperCase().replace(/[./]/g, "-");
}

/**
 * Parses a Tiingo prices response, keeping exact decimals (the numbers are
 * read from the body text, not from floats). Rows without a positive adjusted
 * close are dropped.
 */
export function parseTiingoPrices(raw: Pick<RawResponse, "body">): MonthlyClose[] {
  let json: unknown;
  try {
    json = JSON.parse(raw.body, (key, value, context?: { source?: string }) => (key === "adjClose" && typeof value === "number" && context?.source ? context.source : value));
  } catch {
    throw new ProviderError(TIINGO_PROVIDER_ID, "invalid_response", "prices response is not JSON");
  }
  const parsed = z.array(Row).safeParse(json);
  if (!parsed.success) throw new ProviderError(TIINGO_PROVIDER_ID, "invalid_response", `unexpected prices shape: ${parsed.error.issues[0]?.message}`);
  const out: MonthlyClose[] = [];
  for (const r of parsed.data) {
    if (r.adjClose === null) continue;
    const adjClose = toDecimal(String(r.adjClose));
    if (!adjClose.greaterThan(0)) continue;
    out.push({ date: plainDate(r.date.slice(0, 10)), adjClose });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Monthly adjusted closes for one US ticker between two dates; raw response kept for a year. */
export async function fetchTiingoMonthly(options: TiingoOptions, ticker: string, from: PlainDate, to: PlainDate): Promise<ProviderResult<MonthlyClose[]> & { fromCache: boolean }> {
  const symbol = tiingoTicker(ticker);
  if (!/^[A-Z0-9-]{1,12}$/.test(symbol)) throw new ProviderError(TIINGO_PROVIDER_ID, "unsupported", `ticker ${symbol} is not a Tiingo ticker`);
  const query = `startDate=${from}&endDate=${to}&resampleFreq=monthly`;
  const url = `https://api.tiingo.com/tiingo/daily/${encodeURIComponent(symbol)}/prices?${query}`;
  const request = `GET api.tiingo.com/tiingo/daily/${symbol}/prices?${query}`;
  return fetchRawFirst({
    provider: TIINGO_PROVIDER_ID,
    licence: "personal",
    requestKey: `monthly/${symbol}/${from}/${to}`,
    request,
    maxAgeMs: YEAR_MS,
    store: options.store,
    now: options.now,
    fetchRaw: () =>
      fetchProviderText(TIINGO_PROVIDER_ID, url, request, {
        ...options,
        headers: { Authorization: `Token ${options.apiKey}`, Accept: "application/json", ...options.headers },
      }),
    parse: parseTiingoPrices,
  });
}

const figure = z.union([z.number(), z.string()]).nullable().optional();
const DailyRow = z.object({ date: z.string().min(10), open: figure, high: figure, low: figure, close: z.union([z.number(), z.string()]), adjClose: figure, volume: figure });

/** Daily bars in US dollars, as traded, with the close adjusted for dividends and splits beside them. */
export function parseTiingoDaily(raw: Pick<RawResponse, "body">, range: DateRange): PriceBar[] {
  let json: unknown;
  try {
    json = JSON.parse(raw.body, (_key, value, context?: { source?: string }) => (typeof value === "number" && context?.source ? context.source : value));
  } catch {
    throw new ProviderError(TIINGO_PROVIDER_ID, "invalid_response", "prices response is not JSON");
  }
  const parsed = z.array(DailyRow).safeParse(json);
  if (!parsed.success) throw new ProviderError(TIINGO_PROVIDER_ID, "invalid_response", `unexpected prices shape: ${parsed.error.issues[0]?.message}`);
  const decimal = (v: string | number | null | undefined) => (v === null || v === undefined ? null : toDecimal(String(v)));
  const bars = parsed.data
    .map((r): PriceBar => ({
      date: plainDate(r.date.slice(0, 10)),
      open: decimal(r.open),
      high: decimal(r.high),
      low: decimal(r.low),
      close: toDecimal(String(r.close)),
      adjustedClose: decimal(r.adjClose),
      volume: decimal(r.volume),
      currency: currency("USD"),
    }))
    .filter((b) => b.close.greaterThan(0) && !isBefore(b.date, range.from) && !isAfter(b.date, range.to));
  return validatePriceBars(TIINGO_PROVIDER_ID, bars, range);
}

/** Daily prices of US-listed shares; the symbol is the plain ticker. */
export class TiingoProvider implements PriceProvider {
  readonly id = TIINGO_PROVIDER_ID;

  constructor(private readonly options: TiingoOptions) {
    if (!options.apiKey) throw new ProviderError(TIINGO_PROVIDER_ID, "unauthorised", "TIINGO_API_KEY is not set");
  }

  getDailyPrices(symbol: ProviderSymbol, range: DateRange): Promise<ProviderResult<PriceBar[]>> {
    if (symbol.provider !== TIINGO_PROVIDER_ID) throw new ProviderError(TIINGO_PROVIDER_ID, "unsupported", `not a Tiingo symbol: ${symbol.provider}`);
    const ticker = tiingoTicker(symbol.symbol);
    if (!/^[A-Z0-9-]{1,12}$/.test(ticker)) throw new ProviderError(TIINGO_PROVIDER_ID, "unsupported", `ticker ${ticker} is not a Tiingo ticker`);
    if (compareDates(range.from, range.to) > 0) throw new RangeError("range starts after it ends");
    const path = `${ticker}/prices?startDate=${range.from}&endDate=${range.to}`;
    const request = `GET api.tiingo.com/tiingo/daily/${path}`;
    return fetchRawFirst({
      provider: TIINGO_PROVIDER_ID,
      licence: "personal",
      requestKey: `daily/${ticker}/${range.from}/${range.to}`,
      request,
      maxAgeMs: 12 * 60 * 60 * 1000,
      store: this.options.store,
      now: this.options.now,
      fetchRaw: () =>
        fetchProviderText(TIINGO_PROVIDER_ID, `https://api.tiingo.com/tiingo/daily/${path}`, request, {
          ...this.options,
          headers: { Authorization: `Token ${this.options.apiKey}`, Accept: "application/json", ...this.options.headers },
        }),
      parse: (raw) => parseTiingoDaily(raw, range),
    });
  }
}
