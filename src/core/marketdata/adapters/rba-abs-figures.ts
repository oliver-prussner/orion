import { toDecimal } from "@/core/finance";
import { ProviderError } from "../errors";
import { fetchProviderText } from "../http";
import { fetchRawFirst } from "../raw-store";
import type { ProviderResult, RawResponse } from "../types";
import type { AbsObservation, AbsSeries } from "./abs-releases";
import { parseRbaSeries, type RbaCashRateOptions } from "./rba-cash-rate";

/**
 * The ABS headline figures as the Reserve Bank republishes them in its
 * statistical tables, usually on the day of the release (D-163). Read only
 * while the ABS's own data service does not answer. Free, no key. Series ids
 * and layout were checked against the live files on 2026-12-30.
 */
export const RBA_ABS_FIGURES_PROVIDER_ID = "rba-abs-figures";

interface RbaCopy {
  readonly table: string;
  readonly seriesId: string;
  /** The table gives a level; the headline is its growth from the period before, in per cent. */
  readonly growth?: true;
}

const RBA_COPIES: Record<string, RbaCopy> = {
  cpi: { table: "g4", seriesId: "GCPIAGYPM" },
  unemployment: { table: "h5", seriesId: "GLFSURSA" },
  gdp: { table: "h1", seriesId: "GGDPCVGDP", growth: true },
  wages: { table: "h4", seriesId: "GWPIYP" },
};

/** The two newest figures of an ABS headline series from the RBA's table, newest first, with periods named as the ABS does. */
export function parseRbaCopy(raw: Pick<RawResponse, "body">, series: Pick<AbsSeries, "id">): AbsObservation[] {
  const copy = RBA_COPIES[series.id];
  if (!copy) throw new ProviderError(RBA_ABS_FIGURES_PROVIDER_ID, "invalid_response", `the RBA has no table for ${series.id}`);
  const points = parseRbaSeries(raw, copy.seriesId, RBA_ABS_FIGURES_PROVIDER_ID).slice(-3);
  const monthly = copy.table === "g4" || copy.table === "h5";
  const figures = copy.growth ? points.slice(1).map((p, i) => ({ date: p.date, value: p.value.dividedBy(points[i]!.value).minus(1).times(100).toDecimalPlaces(1) })) : points.slice(-2);
  return figures.reverse().map(({ date, value }) => {
    const [year, month] = [date.slice(0, 4), Number(date.slice(5, 7))];
    if (!monthly && month % 3 !== 0) throw new ProviderError(RBA_ABS_FIGURES_PROVIDER_ID, "invalid_response", `${date} is not the end of a quarter`);
    return { period: monthly ? date.slice(0, 7) : `${year}-Q${month / 3}`, value: toDecimal(value) };
  });
}

/** Through the raw store, reused for 6 hours: a table changes about once a month. */
export async function fetchRbaCopy(options: RbaCashRateOptions, series: AbsSeries): Promise<ProviderResult<AbsObservation[]>> {
  const table = RBA_COPIES[series.id]?.table;
  if (!table) throw new ProviderError(RBA_ABS_FIGURES_PROVIDER_ID, "not_found", `the RBA has no table for ${series.id}`);
  const path = `rba.gov.au/statistics/tables/csv/${table}-data.csv`;
  return fetchRawFirst({
    provider: RBA_ABS_FIGURES_PROVIDER_ID,
    licence: "public",
    requestKey: table,
    request: `GET ${path}`,
    maxAgeMs: 6 * 60 * 60 * 1000,
    store: options.store,
    now: options.now,
    fetchRaw: () => fetchProviderText(RBA_ABS_FIGURES_PROVIDER_ID, `https://www.${path}`, `GET ${path}`, { ...options, headers: { "User-Agent": "Orion (private, non-commercial research tool)", ...options.headers } }),
    parse: (raw) => parseRbaCopy(raw, series),
  });
}
