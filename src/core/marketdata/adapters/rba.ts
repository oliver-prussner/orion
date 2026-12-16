import { currency, dateFromParts, isAfter, isBefore, toDecimal, type CurrencyCode, type PlainDate } from "@/core/finance";
import { ProviderError } from "../errors";
import { fetchProviderText, type HttpOptions } from "../http";
import { fetchRawFirst, type RawResponseStore } from "../raw-store";
import type { DateRange, FxProvider, FxQuote, ProviderResult, RawResponse } from "../types";
import { validateFxQuotes } from "../validation";

/**
 * Reserve Bank of Australia daily exchange rates (statistical table F11.1).
 * Free, no key. One row per Sydney business day: A$1 = x foreign currency,
 * observed at about 4 pm Sydney time. The file covers 2023 to today; older years
 * are in separate historical files (not read yet).
 *
 * Licence is recorded as "personal": the AUD/USD series is sourced from
 * WM/Reuters, so redistribution terms are not the RBA's alone.
 */
export const RBA_PROVIDER_ID = "rba";
export const RBA_F11_URL = "https://www.rba.gov.au/statistics/tables/csv/f11.1-data.csv";
const REQUEST = "GET rba.gov.au/statistics/tables/csv/f11.1-data.csv";

const MONTHS: Record<string, number> = {
  Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12,
};

function rbaDate(text: string): PlainDate | null {
  const match = /^(\d{2})-([A-Z][a-z]{2})-(\d{4})$/.exec(text.trim());
  const month = match ? MONTHS[match[2]!] : undefined;
  if (!match || month === undefined) return null;
  return dateFromParts(Number(match[3]), month, Number(match[1]));
}

/** Parses the F11.1 CSV into AUD-based quotes for one currency, within `range`. */
export function parseRbaF11(raw: Pick<RawResponse, "body">, quote: CurrencyCode, range: DateRange): FxQuote[] {
  const rows = raw.body.split(/\r?\n/).map((line) => line.split(",").map((cell) => cell.trim()));
  const units = rows.find((cells) => cells[0] === "Units");
  const titles = rows.find((cells) => cells[0] === "Title");
  if (!units || !titles) {
    throw new ProviderError(RBA_PROVIDER_ID, "invalid_response", "F11.1 file has no Units or Title row");
  }
  const column = units.findIndex((unit, index) => index > 0 && unit === quote && titles[index] === `A$1=${quote}`);
  if (column < 1) {
    throw new ProviderError(RBA_PROVIDER_ID, "unsupported", `F11.1 has no AUD/${quote} series`);
  }
  const quotes: FxQuote[] = [];
  for (const cells of rows) {
    const date = rbaDate(cells[0] ?? "");
    if (!date || isBefore(date, range.from) || isAfter(date, range.to)) continue;
    const value = cells[column] ?? "";
    if (value === "") continue; // No rate published for this currency that day.
    quotes.push({ base: "AUD", quote, date, rate: toDecimal(value) });
  }
  return validateFxQuotes(RBA_PROVIDER_ID, quotes, range);
}

export interface RbaFxProviderOptions extends HttpOptions {
  readonly store: RawResponseStore;
  /** Reuse a downloaded file younger than this. Default 6 hours: the table updates once a day. */
  readonly maxAgeMs?: number;
  readonly now?: () => Date;
}

export class RbaFxProvider implements FxProvider {
  readonly id = RBA_PROVIDER_ID;

  constructor(private readonly options: RbaFxProviderOptions) {}

  /** Only AUD-based pairs; use the finance library to invert or cross them. */
  async getDailyFxRates(base: CurrencyCode, quote: CurrencyCode, range: DateRange): Promise<ProviderResult<FxQuote[]>> {
    if (base !== "AUD") {
      throw new ProviderError(RBA_PROVIDER_ID, "unsupported", `RBA quotes AUD-based pairs only, not ${base}/${quote}`);
    }
    const checkedQuote = currency(quote);
    return fetchRawFirst({
      provider: RBA_PROVIDER_ID,
      licence: "personal",
      requestKey: "f11.1-data.csv",
      request: REQUEST,
      maxAgeMs: this.options.maxAgeMs ?? 6 * 60 * 60 * 1000,
      store: this.options.store,
      now: this.options.now,
      fetchRaw: () =>
        fetchProviderText(RBA_PROVIDER_ID, RBA_F11_URL, REQUEST, {
          ...this.options,
          headers: { "User-Agent": "Orion (private research tool)", ...this.options.headers },
        }),
      parse: (raw) => parseRbaF11(raw, checkedQuote, range),
    });
  }
}
