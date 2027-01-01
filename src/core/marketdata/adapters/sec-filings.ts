import { z } from "zod";
import { plainDate, type PlainDate } from "@/core/finance";
import { ProviderError } from "../errors";
import { fetchProviderText } from "../http";
import { fetchRawFirst } from "../raw-store";
import type { ProviderResult, RawResponse } from "../types";
import { paddedCik, SEC_PROVIDER_ID, type SecEdgarProviderOptions } from "./sec-edgar";

/**
 * A company's recent SEC filings from EDGAR "submissions" (data.sec.gov/submissions/CIK##########.json):
 * free, no key, public domain. Used by the event spine (issue #199). Only the
 * "recent" block is read (about the last 1,000 filings).
 */

/** Raw-store key of a submissions response: this prefix plus the 10-digit CIK. */
export const SEC_SUBMISSIONS_KEY_PREFIX = "submissions/";

export interface SecFiling {
  /** Accession number, e.g. "0000320193-26-000105"; unique across EDGAR. */
  readonly accessionNumber: string;
  readonly form: string;
  readonly filingDate: PlainDate;
  /** Period or event date the filing reports, when given. */
  readonly reportDate: PlainDate | null;
  /** When EDGAR accepted it (UTC). */
  readonly acceptedAt: Date | null;
  /** 8-K item numbers, e.g. ["2.02", "9.01"]. */
  readonly items: readonly string[];
  readonly description: string | null;
  readonly url: string;
}

const Recent = z.object({
  accessionNumber: z.array(z.string()),
  filingDate: z.array(z.string()),
  reportDate: z.array(z.string()).optional(),
  acceptanceDateTime: z.array(z.string()).optional(),
  form: z.array(z.string()),
  items: z.array(z.string()).optional(),
  primaryDocument: z.array(z.string()).optional(),
  primaryDocDescription: z.array(z.string()).optional(),
});

const Submissions = z.object({ cik: z.union([z.string(), z.number()]), filings: z.object({ recent: Recent }) });

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Parses a submissions response into filings, newest first; `since` keeps only filings on or after that date. */
export function parseSecSubmissions(raw: Pick<RawResponse, "body">, since?: PlainDate): SecFiling[] {
  let json: unknown;
  try {
    json = JSON.parse(raw.body);
  } catch {
    throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", "submissions response is not JSON");
  }
  const parsed = Submissions.safeParse(json);
  if (!parsed.success) throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", `unexpected submissions shape: ${parsed.error.issues[0]?.message}`);
  const r = parsed.data.filings.recent;
  const n = r.accessionNumber.length;
  if ([r.filingDate, r.form].some((a) => a.length !== n)) throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", "submissions arrays differ in length");
  const cik = String(Number(parsed.data.cik));
  const out: SecFiling[] = [];
  for (let i = 0; i < n; i++) {
    const filed = r.filingDate[i]!;
    if (!ISO_DATE.test(filed)) throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", `bad filing date ${filed}`);
    const filingDate = plainDate(filed);
    if (since && filingDate < since) continue;
    const accession = r.accessionNumber[i]!;
    const report = r.reportDate?.[i] ?? "";
    const accepted = r.acceptanceDateTime?.[i] ?? "";
    const acceptedAt = accepted ? new Date(accepted) : null;
    const doc = r.primaryDocument?.[i] ?? "";
    const folder = `https://www.sec.gov/Archives/edgar/data/${cik}/${accession.replace(/-/g, "")}`;
    out.push({
      accessionNumber: accession,
      form: r.form[i]!,
      filingDate,
      reportDate: ISO_DATE.test(report) ? plainDate(report) : null,
      acceptedAt: acceptedAt && !Number.isNaN(acceptedAt.getTime()) ? acceptedAt : null,
      items: (r.items?.[i] ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      description: r.primaryDocDescription?.[i]?.trim() || null,
      url: doc ? `${folder}/${doc}` : `${folder}/`,
    });
  }
  return out.sort((a, b) => (a.filingDate < b.filingDate ? 1 : a.filingDate > b.filingDate ? -1 : 0));
}

/** Fetches a company's submissions through the raw store (reused for 12 hours). */
export async function fetchSecFilings(options: SecEdgarProviderOptions, cik: string, since?: PlainDate): Promise<ProviderResult<SecFiling[]>> {
  if (!/^\d{1,10}$/.test(cik)) throw new ProviderError(SEC_PROVIDER_ID, "unsupported", `expected a numeric SEC CIK, got ${cik}`);
  const padded = paddedCik(cik);
  const url = `https://data.sec.gov/submissions/CIK${padded}.json`;
  const request = `GET data.sec.gov/submissions/CIK${padded}.json`;
  return fetchRawFirst({
    provider: SEC_PROVIDER_ID,
    licence: "public",
    requestKey: `${SEC_SUBMISSIONS_KEY_PREFIX}${padded}`,
    request,
    maxAgeMs: options.maxAgeMs ?? 12 * 60 * 60 * 1000,
    store: options.store,
    now: options.now,
    fetchRaw: () => fetchProviderText(SEC_PROVIDER_ID, url, request, { ...options, headers: { "User-Agent": options.userAgent, Accept: "application/json", ...options.headers } }),
    parse: (raw) => parseSecSubmissions(raw, since),
  });
}

/**
 * The main document of a filing, as HTML. Annual reports run to megabytes and
 * stay available at SEC, so the text is not kept in the raw store; what Orion
 * works out from it is stored with the filing's address.
 */
export async function fetchSecDocument(options: Pick<SecEdgarProviderOptions, "userAgent" | "fetchImpl">, url: string): Promise<string> {
  if (!url.startsWith("https://www.sec.gov/Archives/edgar/data/") || !/\.html?$/i.test(url)) throw new ProviderError(SEC_PROVIDER_ID, "unsupported", "not an HTML filing document");
  const { body } = await fetchProviderText(SEC_PROVIDER_ID, url, `GET ${url.replace("https://", "")}`, { fetchImpl: options.fetchImpl, timeoutMs: 60_000, headers: { "User-Agent": options.userAgent, Accept: "text/html" } });
  return body;
}

const Names = z.object({ name: z.string(), formerNames: z.array(z.object({ name: z.string(), to: z.string().nullish() })).default([]) });

/** What a company is called at SEC, and was until a day not before `since`. */
export async function fetchSecNames(options: Pick<SecEdgarProviderOptions, "userAgent" | "fetchImpl">, cik: string, since: PlainDate): Promise<string[]> {
  const path = `data.sec.gov/submissions/CIK${paddedCik(cik)}.json`;
  const { body } = await fetchProviderText(SEC_PROVIDER_ID, `https://${path}`, `GET ${path}`, { fetchImpl: options.fetchImpl, headers: { "User-Agent": options.userAgent, Accept: "application/json" } });
  let filed: z.infer<typeof Names>;
  try {
    filed = Names.parse(JSON.parse(body));
  } catch (error) {
    throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", "submissions response gives no company name", { cause: error });
  }
  return [filed.name, ...filed.formerNames.filter((n) => !n.to || n.to.slice(0, 10) >= since).map((n) => n.name)];
}

/** A company's industry as EDGAR records it: the four-digit SIC code and its name. */
export interface SecIndustry {
  readonly sic: string;
  readonly description: string | null;
}

const Industry = z.object({ sic: z.union([z.string(), z.number()]).nullish(), sicDescription: z.string().nullish() });

/** The SIC industry in a submissions response; null when EDGAR gives none (funds, some foreign issuers). */
export function parseSecIndustry(raw: Pick<RawResponse, "body">): SecIndustry | null {
  let json: unknown;
  try {
    json = JSON.parse(raw.body);
  } catch {
    throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", "submissions response is not JSON");
  }
  const parsed = Industry.safeParse(json);
  if (!parsed.success) throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", `unexpected submissions shape: ${parsed.error.issues[0]?.message}`);
  const sic = String(parsed.data.sic ?? "").trim();
  if (!/^\d{3,4}$/.test(sic)) return null;
  return { sic: sic.padStart(4, "0"), description: parsed.data.sicDescription?.trim() || null };
}

/**
 * A company's SIC industry. Reads the same raw submissions response as
 * `fetchSecFilings`, so after the filings job has run it costs no SEC call.
 */
export async function fetchSecIndustry(options: SecEdgarProviderOptions, cik: string): Promise<ProviderResult<SecIndustry | null>> {
  if (!/^\d{1,10}$/.test(cik)) throw new ProviderError(SEC_PROVIDER_ID, "unsupported", `expected a numeric SEC CIK, got ${cik}`);
  const padded = paddedCik(cik);
  const url = `https://data.sec.gov/submissions/CIK${padded}.json`;
  const request = `GET data.sec.gov/submissions/CIK${padded}.json`;
  return fetchRawFirst({
    provider: SEC_PROVIDER_ID,
    licence: "public",
    requestKey: `${SEC_SUBMISSIONS_KEY_PREFIX}${padded}`,
    request,
    // Industries rarely change: an older stored response is good enough.
    maxAgeMs: options.maxAgeMs ?? 30 * 24 * 60 * 60 * 1000,
    store: options.store,
    now: options.now,
    fetchRaw: () => fetchProviderText(SEC_PROVIDER_ID, url, request, { ...options, headers: { "User-Agent": options.userAgent, Accept: "application/json", ...options.headers } }),
    parse: (raw) => parseSecIndustry(raw),
  });
}

/** When a company told the market its results and filed its reports, and when its year ends. */
export interface SecReportHistory {
  /** "earnings": an 8-K under item 2.02, results of operations. */
  readonly reports: readonly { readonly kind: "earnings" | "annual_filing" | "quarterly_filing"; readonly date: PlainDate }[];
  /** As SEC has it on file; null when it has none. */
  readonly yearEnd: { readonly month: number; readonly day: number } | null;
  /** Files as a foreign company (20-F, 40-F, 6-K), which SEC sets no quarterly dates for. */
  readonly foreign: boolean;
}

const YearEnd = z.object({ fiscalYearEnd: z.string().nullish() });

/** The report dates in a submissions response, from `since` on, newest first. */
export function parseSecReportHistory(raw: Pick<RawResponse, "body">, since: PlainDate): SecReportHistory {
  const filings = parseSecSubmissions(raw, since);
  const written = /^(\d{2})(\d{2})$/.exec(YearEnd.parse(JSON.parse(raw.body)).fiscalYearEnd ?? "");
  const [month, day] = [Number(written?.[1]), Number(written?.[2])];
  const reports = filings.flatMap((f): SecReportHistory["reports"] => {
    if (f.form === "10-K") return [{ kind: "annual_filing", date: f.filingDate }];
    if (f.form === "10-Q") return [{ kind: "quarterly_filing", date: f.filingDate }];
    return f.form === "8-K" && f.items.includes("2.02") ? [{ kind: "earnings", date: f.filingDate }] : [];
  });
  return {
    reports,
    yearEnd: month >= 1 && month <= 12 && day >= 1 && day <= 31 ? { month, day } : null,
    foreign: !reports.some((r) => r.kind !== "earnings") && filings.some((f) => /^(20-F|40-F|6-K)/.test(f.form)),
  };
}

/**
 * Reads the report dates of a company Orion does not follow. The filing list
 * stays available at SEC and runs to hundreds of kilobytes, so for a company
 * nobody follows it is read and not kept.
 */
export async function fetchSecReportHistory(options: Pick<SecEdgarProviderOptions, "userAgent" | "fetchImpl">, cik: string, since: PlainDate): Promise<SecReportHistory> {
  if (!/^\d{1,10}$/.test(cik)) throw new ProviderError(SEC_PROVIDER_ID, "unsupported", `expected a numeric SEC CIK, got ${cik}`);
  const path = `data.sec.gov/submissions/CIK${paddedCik(cik)}.json`;
  const raw = await fetchProviderText(SEC_PROVIDER_ID, `https://${path}`, `GET ${path}`, { fetchImpl: options.fetchImpl, headers: { "User-Agent": options.userAgent, Accept: "application/json" } });
  return parseSecReportHistory(raw, since);
}
