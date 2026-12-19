import { toDecimal, type Decimal } from "@/core/finance";
import { ProviderError } from "../errors";
import { fetchProviderText, type HttpOptions } from "../http";
import { fetchRawFirst, type RawResponseStore } from "../raw-store";
import type { ProviderResult, RawResponse } from "../types";

/**
 * Headline Australian Bureau of Statistics releases from the ABS Data API
 * (data.api.abs.gov.au, SDMX, free, no key, CC BY 4.0). Used by the event spine
 * (issues #199, #250) to record each new CPI, unemployment, GDP and wage figure
 * as a market-wide event. Series keys and the CSV layout were checked against
 * the live API on 2026-12-19 (provider evaluation part `macro`).
 */
export const ABS_PROVIDER_ID = "abs";

export interface AbsSeries {
  /** Stable id used in event ids. */
  readonly id: string;
  readonly flow: string;
  /** SDMX key: dimension codes in the flow's order. */
  readonly dimensions: string;
  /** How the figure reads in a title, e.g. "Monthly CPI". */
  readonly label: string;
  /** What the value measures, e.g. "a year". */
  readonly measure: string;
  /** Where the ABS publishes the release. */
  readonly url: string;
}

export const ABS_HEADLINE_SERIES: readonly AbsSeries[] = [
  { id: "cpi", flow: "CPI", dimensions: "3.10001.10.50.M", label: "CPI inflation", measure: "% over the year", url: "https://www.abs.gov.au/statistics/economy/price-indexes-and-inflation/consumer-price-index-australia/latest-release" },
  { id: "unemployment", flow: "LF", dimensions: "M13.3.1599.20.AUS.M", label: "Unemployment rate", measure: "% (seasonally adjusted)", url: "https://www.abs.gov.au/statistics/labour/employment-and-unemployment/labour-force-australia/latest-release" },
  { id: "gdp", flow: "ANA_AGG", dimensions: "M2.GPM.20.AUS.Q", label: "GDP growth", measure: "% over the quarter (real, seasonally adjusted)", url: "https://www.abs.gov.au/statistics/economy/national-accounts/australian-national-accounts-national-income-expenditure-and-product/latest-release" },
  { id: "wages", flow: "WPI", dimensions: "3.THRPEB.7.TOT.20.AUS.Q", label: "Wage growth", measure: "% over the year (seasonally adjusted)", url: "https://www.abs.gov.au/statistics/economy/price-indexes-and-inflation/wage-price-index-australia/latest-release" },
];

export interface AbsObservation {
  /** ABS period as published: "2026-10" (month) or "2026-Q3" (quarter). */
  readonly period: string;
  readonly value: Decimal;
}

const PERIOD = /^\d{4}-(\d{2}|Q[1-4])$/;

/** Splits one CSV line, keeping commas inside double quotes. */
function cells(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else quoted = !quoted;
    } else if (ch === "," && !quoted) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

/** The observations of one series from an SDMX-CSV response (labels=both), newest first. */
export function parseAbsCsv(raw: Pick<RawResponse, "body">): AbsObservation[] {
  const lines = raw.body.split(/\r?\n/).filter((l) => l.trim() !== "");
  const header = lines[0] ? cells(lines[0]) : [];
  const periodCol = header.findIndex((h) => h.startsWith("TIME_PERIOD"));
  const valueCol = header.indexOf("OBS_VALUE");
  if (periodCol < 0 || valueCol < 0) throw new ProviderError(ABS_PROVIDER_ID, "invalid_response", "ABS response has no TIME_PERIOD or OBS_VALUE column");
  const out: AbsObservation[] = [];
  for (const line of lines.slice(1)) {
    const row = cells(line);
    const period = row[periodCol] ?? "";
    const value = row[valueCol] ?? "";
    if (value === "") continue;
    if (!PERIOD.test(period)) throw new ProviderError(ABS_PROVIDER_ID, "invalid_response", `unexpected ABS period ${period}`);
    if (!/^-?\d+(\.\d+)?$/.test(value)) throw new ProviderError(ABS_PROVIDER_ID, "invalid_response", `bad ABS value ${value} for ${period}`);
    out.push({ period, value: toDecimal(value) });
  }
  if (out.length === 0) throw new ProviderError(ABS_PROVIDER_ID, "invalid_response", "ABS series has no observations");
  return out.sort((a, b) => (a.period < b.period ? 1 : a.period > b.period ? -1 : 0));
}

export interface AbsOptions extends HttpOptions {
  readonly store: RawResponseStore;
  readonly now?: () => Date;
}

/** The two newest observations of a series through the raw store (reused for 50 minutes, so hourly runs see a release the same day). */
export async function fetchAbsSeries(options: AbsOptions, series: AbsSeries): Promise<ProviderResult<AbsObservation[]>> {
  const path = `ABS,${series.flow}/${series.dimensions}`;
  const url = `https://data.api.abs.gov.au/rest/data/${path}?lastNObservations=2&dimensionAtObservation=AllDimensions`;
  const request = `GET data.api.abs.gov.au/rest/data/${path}?lastNObservations=2`;
  return fetchRawFirst({
    provider: ABS_PROVIDER_ID,
    licence: "redistributable",
    requestKey: `abs/${series.flow}/${series.dimensions}`,
    request,
    maxAgeMs: 50 * 60 * 1000,
    store: options.store,
    now: options.now,
    fetchRaw: () =>
      fetchProviderText(ABS_PROVIDER_ID, url, request, {
        ...options,
        headers: { "User-Agent": "Orion (private, non-commercial research tool)", Accept: "application/vnd.sdmx.data+csv;labels=both", ...options.headers },
      }),
    parse: parseAbsCsv,
  });
}
