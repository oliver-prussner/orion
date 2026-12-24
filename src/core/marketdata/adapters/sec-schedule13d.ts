import { toDecimal } from "@/core/finance";
import { ProviderError } from "../errors";
import { fetchProviderText } from "../http";
import { fetchRawFirst } from "../raw-store";
import type { ProviderResult, RawResponse } from "../types";
import { SEC_PROVIDER_ID, type SecEdgarProviderOptions } from "./sec-edgar";
import { form4XmlUrl } from "./sec-form4";
import { blocks, first } from "./sec-xml";

/**
 * Who holds how much, from a Schedule 13D: filed by a holder of 5% or more who
 * may want a say in the company. XML since December 2024, free and public
 * domain. Layout checked on 26 filings of 17 to 23 December 2026.
 */

/** Raw-store key of a 13D document: this prefix plus the accession number. */
export const SEC_SCHEDULE13D_KEY_PREFIX = "schedule13d/";
/** Filed documents never change, so a stored copy is always reused. */
const FOREVER_MS = 100 * 365 * 24 * 60 * 60 * 1000;

export interface Schedule13d {
  /** The company the stake is in, without leading zeros. */
  readonly issuerCik: string;
  readonly issuerName: string;
  /** The filer with the largest stake; the others in a group usually report the same shares. */
  readonly holder: string;
  /** Percent of the class, decimal text. */
  readonly percent: string;
}

/** Parses a Schedule 13D XML document. Throws `invalid_response` when it isn't one or a field is missing. */
export function parseSchedule13d(raw: Pick<RawResponse, "body">): Schedule13d {
  const xml = raw.body;
  const issuer = blocks(xml, "issuerInfo")[0] ?? "";
  const issuerCik = first(issuer, "issuerCIK");
  const issuerName = first(issuer, "issuerName");
  if (!issuerCik || !/^\d{1,10}$/.test(issuerCik) || !issuerName) throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", "not a Schedule 13D, or no issuer named");
  const holders = blocks(xml, "reportingPersonInfo").flatMap((p) => {
    const [holder, percent] = [first(p, "reportingPersonName"), first(p, "percentOfClass")];
    return holder && percent && /^\d{1,3}(\.\d+)?$/.test(percent) && toDecimal(percent).lte(100) ? [{ holder, percent }] : [];
  });
  const largest = holders.reduce<(typeof holders)[number] | null>((a, b) => (a === null || toDecimal(b.percent).gt(a.percent) ? b : a), null);
  if (!largest) throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", "Schedule 13D states no percentage");
  return { issuerCik: String(Number(issuerCik)), issuerName, ...largest };
}

/** Fetches one Schedule 13D through the raw store. Filings before the XML rule are `unsupported`. */
export async function fetchSchedule13d(options: SecEdgarProviderOptions, accessionNumber: string, primaryDocumentUrl: string): Promise<ProviderResult<Schedule13d>> {
  const url = form4XmlUrl(primaryDocumentUrl);
  if (!url.startsWith("https://www.sec.gov/Archives/edgar/data/") || !url.toLowerCase().endsWith(".xml")) throw new ProviderError(SEC_PROVIDER_ID, "unsupported", "Schedule 13D has no XML document");
  const request = `GET ${url.replace("https://", "")}`;
  return fetchRawFirst({
    provider: SEC_PROVIDER_ID,
    licence: "public",
    requestKey: `${SEC_SCHEDULE13D_KEY_PREFIX}${accessionNumber}`,
    request,
    maxAgeMs: FOREVER_MS,
    store: options.store,
    now: options.now,
    fetchRaw: () => fetchProviderText(SEC_PROVIDER_ID, url, request, { ...options, headers: { "User-Agent": options.userAgent, Accept: "application/xml,text/xml", ...options.headers } }),
    parse: parseSchedule13d,
  });
}
