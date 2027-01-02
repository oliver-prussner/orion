import { z } from "zod";
import { ProviderError } from "@/core/marketdata/errors";
import type { FetchLike } from "@/core/marketdata/http";
import { FINANCIAL_FILINGS_BASE_URL, FINANCIAL_FILINGS_PROVIDER_ID, type Announcement, type CreditStatus } from "./types";

const P = FINANCIAL_FILINGS_PROVIDER_ID;

const FilingRow = z.object({
  id: z.number().int().positive(),
  title: z.string().max(2000),
  release_datetime: z.iso.datetime({ offset: true }),
  document_url: z.url().nullable().optional(),
  viewer_url: z.url().nullable().optional(),
  company: z.object({ id: z.number().int().positive(), name: z.string().max(500), isins: z.array(z.string().max(20)).default([]) }),
  filing_type: z.object({ code: z.string().max(40), name: z.string().max(200), category: z.object({ name: z.string().max(200) }) }),
  source_filing_type: z.string().max(300).nullable().optional(),
  ingestion_mode: z.string().max(40).nullable().optional(),
});

const FilingPage = z.object({ next: z.string().nullable(), results: z.array(FilingRow).max(1000) });

export interface ListOptions {
  /** ISO alpha-2 countries, e.g. ["AU"]. */
  readonly countries?: readonly string[];
  /** Only companies on the provider account's watchlist. */
  readonly onWatchlist?: boolean;
  /** Released at or after this time. */
  readonly releasedFrom: Date;
  readonly pageSize?: number;
  /** Only this company, by the provider's id. */
  readonly companyId?: number;
  /** Words in the title. */
  readonly search?: string;
  /** Cursor from the previous page's `next`; omit for the first page. */
  readonly cursor?: string;
}

export interface FilingsPage {
  readonly announcements: Announcement[];
  /** Cursor for the next page; null on the last page. */
  readonly nextCursor: string | null;
  readonly credits: CreditStatus;
  /** Body exactly as received, for the raw store. */
  readonly raw: string;
}

const toAnnouncement = (r: z.infer<typeof FilingRow>): Announcement => ({
  providerId: String(r.id),
  providerCompanyId: r.company.id,
  companyName: r.company.name,
  isins: r.company.isins,
  title: r.title,
  releasedAt: new Date(r.release_datetime),
  typeCode: r.filing_type.code,
  typeName: r.filing_type.name,
  categoryName: r.filing_type.category.name,
  sourceFilingType: r.source_filing_type ?? null,
  documentUrl: r.document_url ?? null,
  viewerUrl: r.viewer_url ?? null,
  realtime: r.ingestion_mode === "REALTIME",
});

const int = (v: string | null) => (v !== null && /^\d+$/.test(v.trim()) ? Number(v.trim()) : null);

export function readCredits(headers: Headers): CreditStatus {
  const unit = headers.get("x-ratelimit-monthly-unit");
  return {
    monthlyLimit: int(headers.get("x-ratelimit-monthly-limit")),
    monthlyRemaining: int(headers.get("x-ratelimit-monthly-remaining")),
    unit: unit === "credits" || unit === "requests" ? unit : null,
    charged: int(headers.get("x-credits-charged")),
  };
}

/** The cursor value from a `next` URL; null when there is no next page. */
export function cursorFrom(next: string | null): string | null {
  if (!next) return null;
  try {
    return new URL(next).searchParams.get("cursor");
  } catch {
    return null;
  }
}

/** Builds the list URL. Exported for tests; holds no secret. */
export function listUrl(o: ListOptions): string {
  const q = new URLSearchParams();
  q.set("ordering", "release_datetime");
  q.set("release_datetime_from", o.releasedFrom.toISOString().replace(/\.\d{3}Z$/, "Z"));
  q.set("page_size", String(Math.min(Math.max(o.pageSize ?? 100, 1), 100)));
  q.set("cursor", o.cursor ?? "");
  if (o.countries?.length) q.set("countries", o.countries.join(","));
  if (o.onWatchlist !== undefined) q.set("on_watchlist", String(o.onWatchlist));
  if (o.companyId !== undefined) q.set("company", String(o.companyId));
  if (o.search) q.set("search", o.search);
  return `${FINANCIAL_FILINGS_BASE_URL}/filings/?${q.toString()}`;
}

const CompanyPage = z.object({ count: z.number().int().nonnegative(), results: z.array(z.object({ id: z.number().int().positive(), name: z.string().max(500), isins: z.array(z.string().max(20)).default([]) })).max(100) });

export interface ResolvedCompany {
  readonly id: number;
  readonly name: string;
  readonly isins: readonly string[];
}

async function getText(apiKey: string, url: string, what: string, fetchImpl: FetchLike, accept: string): Promise<{ raw: string; credits: CreditStatus }> {
  if (!apiKey) throw new ProviderError(P, "unauthorised", "no API key configured");
  let response: Response;
  try {
    response = await fetchImpl(url, { headers: { "X-API-Key": apiKey, Accept: accept }, signal: AbortSignal.timeout(30_000) });
  } catch (error) {
    throw new ProviderError(P, "unavailable", `request failed: ${what}`, { cause: error });
  }
  if (!response.ok) {
    const kind = response.status === 429 || response.status === 402 ? "rate_limited" : response.status === 401 || response.status === 403 ? "unauthorised" : response.status === 404 ? "not_found" : "unavailable";
    throw new ProviderError(P, kind, `HTTP ${response.status} for ${what}`);
  }
  return { raw: await response.text(), credits: readCredits(response.headers) };
}

async function getJson(apiKey: string, url: string, what: string, fetchImpl: FetchLike): Promise<{ json: unknown; raw: string; credits: CreditStatus }> {
  const { raw, credits } = await getText(apiKey, url, what, fetchImpl, "application/json");
  try {
    return { json: JSON.parse(raw), raw, credits };
  } catch (error) {
    throw new ProviderError(P, "invalid_response", `${what}: body is not JSON`, { cause: error });
  }
}

const UsageBody = z.object({ free_credits: z.object({ remaining: z.number().int().nonnegative() }).nullable() });

/** Credits left this month (free to ask); null when the account has no free pool. */
export async function creditsRemaining(apiKey: string, fetchImpl: FetchLike = fetch): Promise<number | null> {
  const { json } = await getJson(apiKey, `${FINANCIAL_FILINGS_BASE_URL}/usage/`, "usage", fetchImpl);
  const parsed = UsageBody.safeParse(json);
  if (!parsed.success) throw new ProviderError(P, "invalid_response", `usage: ${parsed.error.issues[0]?.message ?? "unexpected shape"}`);
  return parsed.data.free_credits?.remaining ?? null;
}

/** Enough for the form itself; the annexures of a bank's notice run to hundreds of pages. */
const MARKDOWN_WINDOW = 40_000;

/** A quarterly cash flow report follows an activities report with its drilling tables. */
export const WHOLE_REPORT_WINDOW = 400_000;

/** The start of one filing as text (6 credits, whatever the length). */
export async function filingMarkdown(apiKey: string, filingId: string, fetchImpl: FetchLike = fetch, window = MARKDOWN_WINDOW): Promise<{ markdown: string; credits: CreditStatus }> {
  if (!/^\d{1,15}$/.test(filingId)) throw new ProviderError(P, "unsupported", "filing id not in the expected form");
  const { raw, credits } = await getText(apiKey, `${FINANCIAL_FILINGS_BASE_URL}/filings/${filingId}/markdown/?limit=${window}`, "filing text", fetchImpl, "text/markdown");
  return { markdown: raw, credits };
}

/**
 * Finds the provider's company for an exchange ticker (1 credit). Null unless
 * exactly one company matches, so a wrong company is never linked.
 */
export async function resolveCompany(apiKey: string, ticker: string, country: string, fetchImpl: FetchLike = fetch): Promise<{ company: ResolvedCompany | null; credits: CreditStatus }> {
  if (!/^[A-Z0-9.]{1,12}$/.test(ticker) || !/^[A-Z]{2}$/.test(country)) throw new ProviderError(P, "unsupported", "ticker or country not in the expected form");
  const q = new URLSearchParams({ ticker, countries: country, page_size: "2" });
  const { json, credits } = await getJson(apiKey, `${FINANCIAL_FILINGS_BASE_URL}/companies/?${q.toString()}`, "resolve company", fetchImpl);
  const parsed = CompanyPage.safeParse(json);
  if (!parsed.success) throw new ProviderError(P, "invalid_response", `resolve company: ${parsed.error.issues[0]?.message ?? "unexpected shape"}`);
  const only = parsed.data.count === 1 ? parsed.data.results[0] : undefined;
  return { company: only ? { id: only.id, name: only.name, isins: only.isins } : null, credits };
}

/**
 * Lists filings released since a time, oldest first (1 credit a page). Every
 * failure becomes a ProviderError; the key is sent only in the X-API-Key header.
 */
export async function listFilings(apiKey: string, o: ListOptions, fetchImpl: FetchLike = fetch): Promise<FilingsPage> {
  const { json, raw, credits } = await getJson(apiKey, listUrl(o), "list filings", fetchImpl);
  const parsed = FilingPage.safeParse(json);
  if (!parsed.success) throw new ProviderError(P, "invalid_response", `list filings: ${parsed.error.issues[0]?.message ?? "unexpected shape"}`);
  return { announcements: parsed.data.results.map(toAnnouncement), nextCursor: cursorFrom(parsed.data.next), credits, raw };
}

const Decimalish = z.string().regex(/^-?\d+(\.\d+)?$/).max(40);

const LineItem = z.object({
  code: z.string().max(120),
  value: Decimalish.nullable(),
  raw_value: Decimalish.nullable().optional(),
  scale: z.string().max(40).nullable().optional(),
  currency: z.string().max(3).nullable().optional(),
  available_at: z.iso.datetime({ offset: true }).nullable().optional(),
  trust_grade: z.string().max(40).nullable().optional(),
  trust_tier_accuracy: z.number().nullable().optional(),
});

const Statement = z.object({
  statement_type: z.string().max(10),
  currency: z.object({ code: z.string().max(3) }).nullable().optional(),
  is_comparative: z.boolean().nullable().optional(),
  line_items: z.array(LineItem).max(2000),
});

const FinancialsBody = z.object({
  company_id: z.number().int().positive(),
  periods: z
    .array(
      z.object({
        fiscal_year: z.number().int(),
        fiscal_period: z.string().max(10),
        period_start_date: z.iso.date().nullable().optional(),
        period_end_date: z.iso.date(),
        statements: z.array(Statement).max(20),
      }),
    )
    .max(100),
});

export type FinancialsResponse = z.infer<typeof FinancialsBody>;

/** Builds the financials URL. Exported for tests; holds no secret. */
export function financialsUrl(companyId: number, fiscalYearFrom: number): string {
  const q = new URLSearchParams({ fiscal_period: "FY", fiscal_year_from: String(fiscalYearFrom) });
  return `${FINANCIAL_FILINGS_BASE_URL}/companies/${companyId}/financials/?${q.toString()}`;
}

/**
 * A company's standardised annual statements (40 credits a call). ASX figures
 * are graded "silver" by the provider (about 82% accurate): treat them as
 * provider-standardised, not checked against the report.
 */
export async function fetchFinancials(apiKey: string, companyId: number, fiscalYearFrom: number, fetchImpl: FetchLike = fetch): Promise<{ financials: FinancialsResponse; credits: CreditStatus; raw: string }> {
  if (!Number.isInteger(companyId) || companyId <= 0) throw new ProviderError(P, "unsupported", "company id not in the expected form");
  const { json, raw, credits } = await getJson(apiKey, financialsUrl(companyId, fiscalYearFrom), "company financials", fetchImpl);
  return { financials: parseFinancials(json), credits, raw };
}

/** Validates a financials body (fresh or from the raw store); throws a ProviderError on an unexpected shape. */
export function parseFinancials(json: unknown): FinancialsResponse {
  const parsed = FinancialsBody.safeParse(json);
  if (!parsed.success) throw new ProviderError(P, "invalid_response", `company financials: ${parsed.error.issues[0]?.message ?? "unexpected shape"}`);
  return parsed.data;
}

/** Reads the credit headers with the cheapest call there is: one company record (1 credit). */
export async function creditCheck(apiKey: string, companyId: number, fetchImpl: FetchLike = fetch): Promise<CreditStatus> {
  if (!Number.isInteger(companyId) || companyId <= 0) throw new ProviderError(P, "unsupported", "company id not in the expected form");
  const { credits } = await getJson(apiKey, `${FINANCIAL_FILINGS_BASE_URL}/companies/${companyId}/`, "credit check", fetchImpl);
  return credits;
}
