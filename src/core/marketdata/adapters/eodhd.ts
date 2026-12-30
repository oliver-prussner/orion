import { z } from "zod";
import { compareDates, currency, isAfter, isBefore, plainDate, toDecimal, type CurrencyCode, type Decimal, type PlainDate } from "@/core/finance";
import { ProviderError } from "../errors";
import { fetchProviderText, type HttpOptions } from "../http";
import { fetchRawFirst, type RawResponseStore } from "../raw-store";
import type { CorporateAction, CorporateActionsProvider, DateRange, PriceBar, PriceProvider, ProviderResult, ProviderSymbol, RawResponse } from "../types";
import { validateCorporateActions, validatePriceBars } from "../validation";

/**
 * EODHD end-of-day prices, dividends, splits and exchange symbol lists (A6
 * evaluation, issue #20).
 * Symbols are EODHD's own, e.g. "BHP.AU" or "AAPL.US". The free plan allows 20
 * calls a day and one year of history; responses are kept in the raw store and
 * reused while fresh, so a repeat request costs no call.
 *
 * Numbers are read from the JSON text exactly as sent (never through a binary
 * float), and the API key never appears in stored requests or errors.
 * Licence "personal": EODHD data is for the subscriber's own use.
 */
export const EODHD_PROVIDER_ID = "eodhd";
const BASE_URL = "https://eodhd.com/api";

/** Trading currency by EODHD exchange suffix. Only exchanges Orion uses are listed. */
const EXCHANGE_CURRENCY: Record<string, CurrencyCode> = { AU: currency("AUD"), US: currency("USD"), LSE: currency("GBP"), TO: currency("CAD"), V: currency("CAD"), XETRA: currency("EUR"), ST: currency("SEK"), HE: currency("EUR") };

/** London shares that trade in pounds are quoted in pence; those that trade in dollars or euros are not (checked on BP, 30 Dec 2026). */
const PENCE_SUFFIX = "LSE";

export function eodhdCurrency(symbol: string): CurrencyCode {
  const suffix = /^[A-Z0-9.-]+\.([A-Z]+)$/.exec(symbol)?.[1];
  const code = suffix ? EXCHANGE_CURRENCY[suffix] : undefined;
  if (!code) throw new ProviderError(EODHD_PROVIDER_ID, "unsupported", `no currency known for ${symbol}`);
  return code;
}

/** JSON.parse that keeps numbers as their exact source text. */
function parseExactJson(text: string): unknown {
  try {
    return JSON.parse(text, (_key, value: unknown, context?: { source?: string }) =>
      typeof value === "number" && context?.source !== undefined ? context.source : value,
    );
  } catch (error) {
    throw new ProviderError(EODHD_PROVIDER_ID, "invalid_response", "response is not JSON", { cause: error });
  }
}

const decimalText = z.union([z.string(), z.number()]).transform((v) => String(v));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const EodRow = z.object({
  date: isoDate,
  open: decimalText.nullable(),
  high: decimalText.nullable(),
  low: decimalText.nullable(),
  close: decimalText,
  adjusted_close: decimalText.nullable().optional(),
  volume: decimalText.nullable().optional(),
});
const DividendRow = z.object({
  date: isoDate,
  paymentDate: isoDate.nullable().optional(),
  unadjustedValue: decimalText,
  currency: z.string().length(3),
  franking: z.string().nullable().optional(),
});
const SymbolRow = z.object({ Code: z.string(), Name: z.string(), Type: z.string(), Isin: z.string().nullable().optional() });
const SplitRow = z.object({ date: isoDate, split: z.string().regex(/^\d+(\.\d+)?\/\d+(\.\d+)?$/) });

function parseRows<T>(schema: z.ZodType<T>, raw: Pick<RawResponse, "body">, what: string): T[] {
  const result = z.array(schema).safeParse(parseExactJson(raw.body));
  if (!result.success) throw new ProviderError(EODHD_PROVIDER_ID, "invalid_response", `${what}: ${result.error.issues[0]?.message ?? "unexpected shape"}`);
  return result.data;
}

function optionalDecimal(value: string | null | undefined): Decimal | null {
  return value === null || value === undefined ? null : toDecimal(value);
}

function inRange(date: PlainDate, range: DateRange): boolean {
  return !isBefore(date, range.from) && !isAfter(date, range.to);
}

export function parseEodhdPrices(raw: Pick<RawResponse, "body">, symbol: string, range: DateRange, traded?: CurrencyCode): PriceBar[] {
  const usual = eodhdCurrency(symbol);
  const tradingCurrency = traded ?? usual;
  const inPence = symbol.endsWith(`.${PENCE_SUFFIX}`) && tradingCurrency === usual;
  const amount = <T extends Decimal | null>(value: T): T => (inPence && value ? (value.dividedBy(100) as T) : value);
  const bars = parseRows(EodRow, raw, "prices")
    .map((r): PriceBar => ({
      date: plainDate(r.date),
      open: amount(optionalDecimal(r.open)),
      high: amount(optionalDecimal(r.high)),
      low: amount(optionalDecimal(r.low)),
      close: amount(toDecimal(r.close)),
      adjustedClose: amount(optionalDecimal(r.adjusted_close)),
      volume: optionalDecimal(r.volume),
      currency: tradingCurrency,
    }))
    .filter((b) => inRange(b.date, range));
  return validatePriceBars(EODHD_PROVIDER_ID, bars, range);
}

/** "100%" -> 100; anything else unknown -> null. */
function frankingPercent(text: string | null | undefined): Decimal | null {
  const match = /^\s*(\d+(?:\.\d+)?)\s*%\s*$/.exec(text ?? "");
  return match ? toDecimal(match[1]!) : null;
}

export function parseEodhdDividends(raw: Pick<RawResponse, "body">, range: DateRange): CorporateAction[] {
  const actions = parseRows(DividendRow, raw, "dividends")
    .map((r): CorporateAction => ({
      type: "dividend",
      exDate: plainDate(r.date),
      payDate: r.paymentDate ? plainDate(r.paymentDate) : null,
      // The amount actually paid per share at the time, not adjusted for later splits.
      amount: toDecimal(r.unadjustedValue),
      currency: currency(r.currency),
      frankingPercent: frankingPercent(r.franking),
    }))
    .filter((a) => inRange(a.exDate, range));
  return validateCorporateActions(EODHD_PROVIDER_ID, actions, range);
}

export function parseEodhdSplits(raw: Pick<RawResponse, "body">, range: DateRange): CorporateAction[] {
  const actions = parseRows(SplitRow, raw, "splits")
    .map((r): CorporateAction => {
      // "7.000000/1.000000": 7 new shares for every 1 held.
      const [newShares, oldShares] = r.split.split("/") as [string, string];
      return { type: "split", exDate: plainDate(r.date), from: toDecimal(oldShares), to: toDecimal(newShares) };
    })
    .filter((a) => inRange(a.exDate, range));
  return validateCorporateActions(EODHD_PROVIDER_ID, actions, range);
}

/** One listing from EODHD's exchange symbol list. */
export interface EodhdListing {
  /** Exchange code, e.g. "BHP". */
  readonly code: string;
  readonly name: string;
  readonly type: "stock" | "etf";
  readonly isin: string | null;
}

const LISTING_TYPES: Record<string, EodhdListing["type"]> = { "Common Stock": "stock", ETF: "etf" };
const LISTING_CODE = /^[A-Z0-9]{3,6}$/;

/**
 * EODHD's list of an exchange's symbols, keeping shares and ETFs with a plain
 * exchange code. Funds (EODHD's own "0P..." codes), notes and preferred
 * securities are left out. Layout recorded from GitHub Actions on 2026-12-25
 * (provider evaluation part "eodhd-symbols"): 2,429 ASX rows, 1,888 of them
 * common stock and 484 ETFs.
 */
export function parseEodhdSymbols(raw: Pick<RawResponse, "body">, minimum = 500): EodhdListing[] {
  const rows = parseRows(SymbolRow, raw, "symbols");
  const listings = rows.flatMap((r): EodhdListing[] => {
    const type = LISTING_TYPES[r.Type];
    const code = r.Code.trim().toUpperCase();
    const name = r.Name.trim();
    return type && LISTING_CODE.test(code) && name ? [{ code, name, type, isin: r.Isin?.trim() || null }] : [];
  });
  if (listings.length < minimum) throw new ProviderError(EODHD_PROVIDER_ID, "invalid_response", `symbols: only ${listings.length} listings, expected at least ${minimum}`);
  return listings;
}

export interface EodhdProviderOptions extends HttpOptions {
  readonly apiKey: string;
  readonly store: RawResponseStore;
  /** Reuse a stored response younger than this. Default 12 hours: closes change once a day. */
  readonly maxAgeMs?: number;
  readonly now?: () => Date;
}

export class EodhdProvider implements PriceProvider, CorporateActionsProvider {
  readonly id = EODHD_PROVIDER_ID;

  constructor(private readonly options: EodhdProviderOptions) {
    if (!options.apiKey) throw new ProviderError(EODHD_PROVIDER_ID, "unauthorised", "EODHD_API_KEY is not set");
  }

  private symbolOf(symbol: ProviderSymbol): string {
    if (symbol.provider !== EODHD_PROVIDER_ID) throw new ProviderError(EODHD_PROVIDER_ID, "unsupported", `not an EODHD symbol: ${symbol.provider}`);
    if (!/^[A-Z0-9.-]+\.[A-Z]+$/.test(symbol.symbol)) throw new ProviderError(EODHD_PROVIDER_ID, "unsupported", `bad symbol ${symbol.symbol}`);
    return symbol.symbol;
  }

  private call<T>(path: string, params: Record<string, string>, parse: (raw: RawResponse) => T, maxAgeMs?: number): Promise<ProviderResult<T>> {
    const query = new URLSearchParams({ ...params, fmt: "json" });
    // The key goes on the URL only; the stored request and error text never include it.
    const request = `GET eodhd.com/api/${path}?${query.toString()}`;
    const url = `${BASE_URL}/${path}?${query.toString()}&api_token=${encodeURIComponent(this.options.apiKey)}`;
    return fetchRawFirst({
      provider: EODHD_PROVIDER_ID,
      licence: "personal",
      requestKey: `${path}?${query.toString()}`,
      request,
      maxAgeMs: maxAgeMs ?? this.options.maxAgeMs ?? 12 * 60 * 60 * 1000,
      store: this.options.store,
      now: this.options.now,
      fetchRaw: () => fetchProviderText(EODHD_PROVIDER_ID, url, request, this.options),
      parse,
    });
  }

  /** Shares and ETFs listed on one exchange ("AU" for the ASX); 1 call, reused for a week. */
  getExchangeSymbols(exchange: "AU", minimum?: number): Promise<ProviderResult<EodhdListing[]>> {
    return this.call(`exchange-symbol-list/${exchange}`, {}, (raw) => parseEodhdSymbols(raw, minimum), 7 * 24 * 60 * 60 * 1000);
  }

  getDailyPrices(symbol: ProviderSymbol, range: DateRange): Promise<ProviderResult<PriceBar[]>> {
    const s = this.symbolOf(symbol);
    if (compareDates(range.from, range.to) > 0) throw new RangeError("range starts after it ends");
    return this.call(`eod/${s}`, { from: range.from, to: range.to, period: "d" }, (raw) => parseEodhdPrices(raw, s, range, symbol.currency));
  }

  async getCorporateActions(symbol: ProviderSymbol, range: DateRange): Promise<ProviderResult<CorporateAction[]>> {
    const s = this.symbolOf(symbol);
    const dividends = await this.call(`div/${s}`, { from: range.from, to: range.to }, (raw) => parseEodhdDividends(raw, range));
    const splits = await this.call(`splits/${s}`, { from: range.from, to: range.to }, (raw) => parseEodhdSplits(raw, range));
    const data = [...dividends.data, ...splits.data].sort((a, b) => compareDates(a.exDate, b.exDate));
    // Two responses: the dividends one is returned as the raw record; both are in the raw store.
    return { ...dividends, data };
  }
}
