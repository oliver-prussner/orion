import { Decimal, toDecimal } from "@/core/finance";
import { ProviderError } from "../errors";
import { fetchProviderText } from "../http";
import { fetchRawFirst } from "../raw-store";
import type { ProviderResult, RawResponse } from "../types";
import { SEC_PROVIDER_ID, type SecEdgarProviderOptions } from "./sec-edgar";

/**
 * What an insider did in one SEC Form 4 (issue #199, #251): who filed it, their
 * role, and the open-market buys and sales in the non-derivative table. Read
 * from the filing's XML (www.sec.gov/Archives/...), free and public domain.
 * Grants, option exercises, tax withholding and gifts are counted as "other":
 * they say little about what the insider thinks of the price.
 */

/** Raw-store key of a Form 4 document: this prefix plus the accession number. */
export const SEC_FORM4_KEY_PREFIX = "form4/";
/** A stored filing is reused for a century: filed documents never change. */
const FOREVER_MS = 100 * 365 * 24 * 60 * 60 * 1000;

export type InsiderRole = "director" | "officer" | "ten_percent_owner" | "other";

export interface InsiderTransactionTotals {
  /** Shares bought or sold on market, summed over the filing. */
  readonly shares: Decimal;
  /** Shares times price, in US dollars; zero when no price was given. */
  readonly value: Decimal;
}

export interface Form4Summary {
  readonly owner: string;
  readonly roles: readonly InsiderRole[];
  /** Officer title as written, e.g. "Chief Financial Officer". */
  readonly officerTitle: string | null;
  /** Open-market or private purchases (code P). */
  readonly bought: InsiderTransactionTotals;
  /** Open-market or private sales (code S). */
  readonly sold: InsiderTransactionTotals;
  /** Other non-derivative transactions (grants, exercises, tax withholding, gifts). */
  readonly otherTransactions: number;
  /** True when the filer ticked the Rule 10b5-1 box: trades under a plan set up in advance. */
  readonly underPlan: boolean;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(text: string): string {
  return text
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ENTITIES[e]!)
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .trim();
}

/** Inner text of every `<tag>` block in `xml` (no nesting of the same tag in Form 4). */
function blocks(xml: string, tag: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g");
  for (let m = re.exec(xml); m; m = re.exec(xml)) out.push(m[1]!);
  return out;
}

function first(xml: string, tag: string): string | null {
  const b = blocks(xml, tag)[0];
  return b === undefined ? null : decode(b);
}

/** Form 4 wraps most values as `<tag><value>x</value></tag>`; some are bare. */
function valueOf(xml: string, tag: string): string | null {
  const b = blocks(xml, tag)[0];
  if (b === undefined) return null;
  const inner = first(b, "value");
  return inner ?? decode(b);
}

const flag = (v: string | null) => v !== null && /^(1|true)$/i.test(v);

function amount(raw: string | null, what: string): Decimal {
  if (raw === null || raw === "") return new Decimal(0);
  try {
    return toDecimal(raw.replace(/,/g, ""));
  } catch {
    throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", `Form 4 ${what} is not a number`);
  }
}

/** Parses a Form 4 XML document. Throws `invalid_response` when it isn't one. */
export function parseForm4(raw: Pick<RawResponse, "body">): Form4Summary {
  const xml = raw.body;
  if (!/<ownershipDocument[\s>]/.test(xml)) throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", "not a Form 4 ownership document");
  const owners = blocks(xml, "reportingOwner");
  const names = owners.map((o) => first(o, "rptOwnerName")).filter((n): n is string => !!n);
  const roles = new Set<InsiderRole>();
  let officerTitle: string | null = null;
  for (const o of owners) {
    const rel = blocks(o, "reportingOwnerRelationship")[0] ?? "";
    if (flag(first(rel, "isDirector"))) roles.add("director");
    if (flag(first(rel, "isOfficer"))) roles.add("officer");
    if (flag(first(rel, "isTenPercentOwner"))) roles.add("ten_percent_owner");
    if (flag(first(rel, "isOther"))) roles.add("other");
    officerTitle ??= first(rel, "officerTitle") || null;
  }
  let boughtShares = new Decimal(0);
  let boughtValue = new Decimal(0);
  let soldShares = new Decimal(0);
  let soldValue = new Decimal(0);
  let other = 0;
  for (const t of blocks(xml, "nonDerivativeTransaction")) {
    const code = (first(blocks(t, "transactionCoding")[0] ?? "", "transactionCode") ?? "").toUpperCase();
    const shares = amount(valueOf(t, "transactionShares"), "share count");
    const price = amount(valueOf(t, "transactionPricePerShare"), "price");
    if (code === "P") {
      boughtShares = boughtShares.plus(shares);
      boughtValue = boughtValue.plus(shares.times(price));
    } else if (code === "S") {
      soldShares = soldShares.plus(shares);
      soldValue = soldValue.plus(shares.times(price));
    } else {
      other++;
    }
  }
  return {
    owner: names.length > 0 ? names.join("; ") : "Unnamed filer",
    roles: [...roles],
    officerTitle,
    bought: { shares: boughtShares, value: boughtValue.toDecimalPlaces(2) },
    sold: { shares: soldShares, value: soldValue.toDecimalPlaces(2) },
    otherTransactions: other,
    underPlan: flag(first(xml, "aff10b5One")),
  };
}

/**
 * The raw XML address of a Form 4 from its primary document address: EDGAR
 * lists the styled copy ("xslF345X05/form4.xml"); the XML sits beside it.
 */
export function form4XmlUrl(primaryDocumentUrl: string): string {
  return primaryDocumentUrl.replace(/\/xsl[^/]+\//, "/");
}

/** Fetches one Form 4 through the raw store. Filings never change, so a stored copy is always reused. */
export async function fetchForm4(options: SecEdgarProviderOptions, accessionNumber: string, primaryDocumentUrl: string): Promise<ProviderResult<Form4Summary> & { fromCache: boolean }> {
  const url = form4XmlUrl(primaryDocumentUrl);
  if (!url.startsWith("https://www.sec.gov/Archives/edgar/data/") || !url.toLowerCase().endsWith(".xml")) {
    throw new ProviderError(SEC_PROVIDER_ID, "unsupported", "Form 4 has no XML document");
  }
  const request = `GET ${url.replace("https://", "")}`;
  return fetchRawFirst({
    provider: SEC_PROVIDER_ID,
    licence: "public",
    requestKey: `${SEC_FORM4_KEY_PREFIX}${accessionNumber}`,
    request,
    maxAgeMs: FOREVER_MS,
    store: options.store,
    now: options.now,
    fetchRaw: () => fetchProviderText(SEC_PROVIDER_ID, url, request, { ...options, headers: { "User-Agent": options.userAgent, Accept: "application/xml,text/xml", ...options.headers } }),
    parse: parseForm4,
  });
}
