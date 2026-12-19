import { ProviderError } from "../errors";
import { fetchProviderText, type HttpOptions } from "../http";
import { fetchRawFirst, type RawResponseStore } from "../raw-store";
import type { GicsSector } from "../sic-sectors";
import type { ProviderResult, RawResponse } from "../types";

/**
 * ASX's list of every listed company (company name, ASX code, GICS industry
 * group), published as a free CSV at asx.com.au and refreshed daily. Used to
 * fill the security master with the whole ASX for discovery (#203, #257).
 * Layout checked from GitHub Actions on 2026-12-19 (provider evaluation part
 * "asx"): a title line with the date, a blank line, then a header and one
 * quoted row per company.
 */
export const ASX_LISTINGS_PROVIDER_ID = "asx-listed-companies";
export const ASX_LISTINGS_URL = "https://www.asx.com.au/asx/research/ASXListedCompanies.csv";
export const ASX_LISTINGS_KEY = "listed-companies";

export interface AsxListedCompany {
  readonly name: string;
  /** ASX code, e.g. "BHP". */
  readonly code: string;
  /** GICS industry group as ASX gives it; "Not Applic" and "Class Pend" mean none yet. */
  readonly industryGroup: string;
}

export interface AsxListedCompanies {
  /** The title line, e.g. "ASX listed companies as at Sun Dec 20 02:05:18 AEDT 2026". */
  readonly title: string;
  readonly companies: readonly AsxListedCompany[];
}

const CODE = /^[A-Z0-9]{3,6}$/;

/** Splits one CSV line with quoted fields ("" inside quotes is a quote). */
function csvFields(line: string): string[] {
  const out: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(field);
      field = "";
    } else field += c;
  }
  out.push(field);
  return out.map((f) => f.trim());
}

/** Parses the list. `minimum` guards against a truncated file (the real list has about 2,000). */
export function parseAsxListedCompanies(raw: Pick<RawResponse, "body">, minimum = 500): AsxListedCompanies {
  const lines = raw.body.split(/\r?\n/);
  const headerAt = lines.findIndex((l) => /^company name,\s*asx code,\s*gics industry group$/i.test(l.trim()));
  if (headerAt < 0) throw new ProviderError(ASX_LISTINGS_PROVIDER_ID, "invalid_response", "no 'Company name,ASX code,GICS industry group' header");
  const title = lines.slice(0, headerAt).find((l) => l.trim() !== "")?.trim() ?? "";
  const companies: AsxListedCompany[] = [];
  const seen = new Set<string>();
  for (const line of lines.slice(headerAt + 1)) {
    if (line.trim() === "") continue;
    const fields = csvFields(line);
    if (fields.length !== 3) throw new ProviderError(ASX_LISTINGS_PROVIDER_ID, "invalid_response", `expected 3 fields, got ${fields.length}`);
    const [name, code, industryGroup] = fields as [string, string, string];
    if (!CODE.test(code)) throw new ProviderError(ASX_LISTINGS_PROVIDER_ID, "invalid_response", `bad ASX code ${code}`);
    if (!name) throw new ProviderError(ASX_LISTINGS_PROVIDER_ID, "invalid_response", `no name for ${code}`);
    if (seen.has(code)) continue;
    seen.add(code);
    companies.push({ name, code, industryGroup });
  }
  // A truncated or placeholder file must not be read as "most of the ASX delisted".
  if (companies.length < minimum) throw new ProviderError(ASX_LISTINGS_PROVIDER_ID, "invalid_response", `only ${companies.length} companies listed`);
  return { title, companies };
}

/** GICS industry groups (2023 structure) to their sectors. */
const INDUSTRY_GROUP_SECTORS: Record<string, GicsSector> = {
  "energy": "Energy",
  "materials": "Materials",
  "capital goods": "Industrials",
  "commercial & professional services": "Industrials",
  "transportation": "Industrials",
  "automobiles & components": "Consumer Discretionary",
  "consumer durables & apparel": "Consumer Discretionary",
  "consumer services": "Consumer Discretionary",
  "consumer discretionary distribution & retail": "Consumer Discretionary",
  "retailing": "Consumer Discretionary",
  "consumer staples distribution & retail": "Consumer Staples",
  "food & staples retailing": "Consumer Staples",
  "food, beverage & tobacco": "Consumer Staples",
  "household & personal products": "Consumer Staples",
  "health care equipment & services": "Health Care",
  "pharmaceuticals, biotechnology & life sciences": "Health Care",
  "banks": "Financials",
  "financial services": "Financials",
  "diversified financials": "Financials",
  "insurance": "Financials",
  "software & services": "Information Technology",
  "technology hardware & equipment": "Information Technology",
  "semiconductors & semiconductor equipment": "Information Technology",
  "telecommunication services": "Communication Services",
  "media & entertainment": "Communication Services",
  "utilities": "Utilities",
  "equity real estate investment trusts (reits)": "Real Estate",
  "real estate management & development": "Real Estate",
  "real estate": "Real Estate",
};

/** The GICS sector of an industry group, or null for "Not Applic", "Class Pend" and anything unknown. */
export function gicsSectorForIndustryGroup(group: string): GicsSector | null {
  return INDUSTRY_GROUP_SECTORS[group.trim().toLowerCase().replace(/\s+and\s+/g, " & ").replace(/\s+/g, " ")] ?? null;
}

export interface AsxListingsOptions extends HttpOptions {
  readonly store: RawResponseStore;
  readonly now?: () => Date;
  /** Reuse a stored list younger than this (default 20 hours). */
  readonly maxAgeMs?: number;
}

export async function fetchAsxListedCompanies(options: AsxListingsOptions): Promise<ProviderResult<AsxListedCompanies>> {
  const request = `GET ${ASX_LISTINGS_URL.replace("https://", "")}`;
  return fetchRawFirst({
    provider: ASX_LISTINGS_PROVIDER_ID,
    // ASX data is for personal use under its website terms.
    licence: "personal",
    requestKey: ASX_LISTINGS_KEY,
    request,
    maxAgeMs: options.maxAgeMs ?? 20 * 60 * 60 * 1000,
    store: options.store,
    now: options.now,
    fetchRaw: () => fetchProviderText(ASX_LISTINGS_PROVIDER_ID, ASX_LISTINGS_URL, request, { ...options, headers: { "User-Agent": "Orion (private, non-commercial research tool)", ...options.headers } }),
    parse: (raw) => parseAsxListedCompanies(raw),
  });
}
