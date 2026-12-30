import { dateFromParts, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { ProviderError } from "../errors";
import { fetchProviderText, type HttpOptions } from "../http";
import { fetchRawFirst, type RawResponseStore } from "../raw-store";
import type { ProviderResult, RawResponse } from "../types";

/**
 * The Reserve Bank of Australia's cash rate target (statistical table F1,
 * series FIRMMCRTD, daily, per cent a year; F1.1 holds only monthly averages). Free, no key; the RBA's own
 * statistics. Used by the event spine (issue #199) to record each change of the
 * cash rate as a market-wide event. The file follows the same layout as F11.1
 * (Title, Units, Series ID rows, then dd-Mon-yyyy rows; checked against the
 * live file on 2026-12-19, fixture `rba-f1-excerpt.csv`); the parser fails
 * loudly if the series or layout is not as expected.
 */
export const RBA_CASH_RATE_PROVIDER_ID = "rba-cash-rate";
export const RBA_CASH_RATE_SERIES = "FIRMMCRTD";
export const RBA_F1_URL = "https://www.rba.gov.au/statistics/tables/csv/f1-data.csv";
const REQUEST = "GET rba.gov.au/statistics/tables/csv/f1-data.csv";

const MONTHS: Record<string, number> = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };

function rbaDate(text: string): PlainDate | null {
  // Monthly and quarterly tables write 30/09/2026.
  const plain = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text.trim());
  if (plain) return dateFromParts(Number(plain[3]), Number(plain[2]), Number(plain[1]));
  const match = /^(\d{2})-([A-Z][a-z]{2})-(\d{4})$/.exec(text.trim());
  const month = match ? MONTHS[match[2]!] : undefined;
  if (!match || month === undefined) return null;
  return dateFromParts(Number(match[3]), month, Number(match[1]));
}

export interface SeriesPoint {
  readonly date: PlainDate;
  readonly value: Decimal;
}

/** One series from an RBA statistical table CSV, oldest first; blank cells are skipped. */
export function parseRbaSeries(raw: Pick<RawResponse, "body">, seriesId: string, provider = RBA_CASH_RATE_PROVIDER_ID): SeriesPoint[] {
  const rows = raw.body.split(/\r?\n/).map((line) => line.split(",").map((cell) => cell.trim()));
  const ids = rows.find((cells) => cells[0] === "Series ID");
  if (!ids) throw new ProviderError(provider, "invalid_response", "RBA table has no Series ID row");
  const column = ids.indexOf(seriesId);
  if (column < 1) throw new ProviderError(provider, "invalid_response", `RBA table has no series ${seriesId}`);
  const out: SeriesPoint[] = [];
  for (const cells of rows) {
    const date = rbaDate(cells[0] ?? "");
    if (!date) continue;
    const value = cells[column] ?? "";
    if (value === "") continue;
    if (!/^-?\d+(\.\d+)?$/.test(value)) throw new ProviderError(provider, "invalid_response", `bad value ${value} on ${date}`);
    out.push({ date, value: toDecimal(value) });
  }
  if (out.length === 0) throw new ProviderError(provider, "invalid_response", `series ${seriesId} has no values`);
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Each change of the cash rate target: the first day of the new rate, with the old and new rates. */
export function cashRateChanges(points: readonly SeriesPoint[]): { date: PlainDate; from: Decimal; to: Decimal }[] {
  const out: { date: PlainDate; from: Decimal; to: Decimal }[] = [];
  for (let i = 1; i < points.length; i++) {
    const before = points[i - 1]!;
    const now = points[i]!;
    if (!now.value.equals(before.value)) out.push({ date: now.date, from: before.value, to: now.value });
  }
  return out;
}

export interface RbaCashRateOptions extends HttpOptions {
  readonly store: RawResponseStore;
  readonly now?: () => Date;
}

/** The cash rate target series through the raw store (reused for 6 hours: the table updates once a day). */
export async function fetchRbaCashRate(options: RbaCashRateOptions): Promise<ProviderResult<SeriesPoint[]>> {
  return fetchRawFirst({
    provider: RBA_CASH_RATE_PROVIDER_ID,
    licence: "public",
    requestKey: "f1",
    request: REQUEST,
    maxAgeMs: 6 * 60 * 60 * 1000,
    store: options.store,
    now: options.now,
    fetchRaw: () => fetchProviderText(RBA_CASH_RATE_PROVIDER_ID, RBA_F1_URL, REQUEST, { ...options, headers: { "User-Agent": "Orion (private, non-commercial research tool)", ...options.headers } }),
    parse: (raw) => parseRbaSeries(raw, RBA_CASH_RATE_SERIES),
  });
}
