import { z } from "zod";
import { ProviderError } from "@/core/marketdata/errors";
import { fetchProviderText, type FetchLike } from "@/core/marketdata/http";

/**
 * openFDA enforcement reports (US Food and Drug Administration), free and keyless
 * (240 requests a minute, 1,000 a day without a key). Early-signal source: a Class I
 * recall (a real chance of serious harm) of a listed company's drug or device often
 * weighs on its shares, and the FDA can classify it before the company says much.
 * openFDA data is unvalidated (its disclaimer); Orion stores it as received and labels it.
 */
export const OPENFDA_PROVIDER_ID = "openfda";
export const OPENFDA_BASE_URL = "https://api.fda.gov";
export const OPENFDA_ATTRIBUTION = "Source: openFDA (U.S. Food and Drug Administration) enforcement reports, unvalidated; retrieved on the date shown.";

const P = OPENFDA_PROVIDER_ID;

export type RecallProduct = "drug" | "device";
export const RECALL_CLASSES = ["Class I", "Class II", "Class III", "Not Yet Classified"] as const;
export type RecallClass = (typeof RECALL_CLASSES)[number];

const Ymd = z.string().regex(/^\d{8}$/);
const Text = (max: number) => z.string().max(max);

const Recall = z.object({
  recall_number: Text(40),
  event_id: Text(40),
  status: Text(40),
  classification: z.enum(RECALL_CLASSES),
  product_type: Text(40),
  recalling_firm: Text(500),
  country: Text(100).optional(),
  voluntary_mandated: Text(200).optional(),
  product_description: Text(10_000),
  reason_for_recall: Text(10_000),
  product_quantity: Text(1000).optional(),
  distribution_pattern: Text(5000).optional(),
  recall_initiation_date: Ymd.optional(),
  center_classification_date: Ymd.optional(),
  report_date: Ymd,
  // Drug records name the manufacturer here; device records leave it empty.
  openfda: z.object({ manufacturer_name: z.array(Text(500)).max(50).optional(), brand_name: z.array(Text(500)).max(50).optional() }).optional(),
});

const RecallsPage = z.object({
  meta: z.object({ last_updated: z.string().max(20), results: z.object({ skip: z.number().int().nonnegative(), limit: z.number().int().positive(), total: z.number().int().nonnegative() }) }),
  results: z.array(Recall).max(1000),
});

/** One recall as Orion keeps it. Dates are YYYY-MM-DD. */
export interface RecallRecord {
  readonly recallNumber: string;
  readonly eventId: string;
  readonly product: RecallProduct;
  readonly classification: RecallClass;
  readonly status: string;
  readonly firm: string;
  /** Firm and manufacturer names to match against listed companies. */
  readonly names: readonly string[];
  readonly brands: readonly string[];
  readonly description: string;
  readonly reason: string;
  readonly quantity: string | null;
  readonly voluntary: boolean | null;
  readonly initiatedOn: string | null;
  readonly classifiedOn: string | null;
  readonly reportedOn: string;
}

export interface RecallsPage {
  readonly recalls: RecallRecord[];
  readonly total: number;
  readonly skip: number;
  /** Date openFDA last refreshed the dataset. */
  readonly lastUpdated: string;
  readonly raw: string;
  readonly url: string;
}

const isoDate = (ymd: string) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
const compact = (iso: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw new ProviderError(P, "unsupported", "dates must be YYYY-MM-DD");
  return iso.replaceAll("-", "");
};

function toRecord(r: z.infer<typeof Recall>, product: RecallProduct): RecallRecord {
  const names = [r.recalling_firm, ...(r.openfda?.manufacturer_name ?? [])].map((n) => n.trim()).filter(Boolean);
  const v = r.voluntary_mandated?.toLowerCase() ?? "";
  return {
    recallNumber: r.recall_number,
    eventId: r.event_id,
    product,
    classification: r.classification,
    status: r.status,
    firm: r.recalling_firm.trim(),
    names: [...new Set(names)],
    brands: [...new Set(r.openfda?.brand_name ?? [])],
    description: r.product_description.trim(),
    reason: r.reason_for_recall.trim(),
    quantity: r.product_quantity?.trim() || null,
    voluntary: v.startsWith("voluntary") ? true : v.includes("mandated") || v.includes("fda") ? false : null,
    initiatedOn: r.recall_initiation_date ? isoDate(r.recall_initiation_date) : null,
    classifiedOn: r.center_classification_date ? isoDate(r.center_classification_date) : null,
    reportedOn: isoDate(r.report_date),
  };
}

export interface RecallQuery {
  readonly product: RecallProduct;
  /** Report dates, inclusive (YYYY-MM-DD). */
  readonly reportedFrom: string;
  readonly reportedTo: string;
  /** Class I only by default: the recalls serious enough to matter to a share price. */
  readonly classes?: readonly RecallClass[];
  readonly limit?: number;
  readonly skip?: number;
}

/** The request URL. Exported for tests; holds no secret. */
export function recallsUrl(q: RecallQuery): string {
  const classes = q.classes ?? ["Class I"];
  const classFilter = classes.length === 1 ? `classification:"${classes[0]}"` : `(${classes.map((c) => `classification:"${c}"`).join("+")})`;
  const search = `${classFilter}+AND+report_date:[${compact(q.reportedFrom)}+TO+${compact(q.reportedTo)}]`;
  const limit = Math.min(Math.max(q.limit ?? 100, 1), 1000);
  const skip = Math.max(q.skip ?? 0, 0);
  // openFDA reads "+" as a space and wants quotes and brackets as they are, so the search is not form-encoded.
  return `${OPENFDA_BASE_URL}/${q.product}/enforcement.json?search=${search.replaceAll(" ", "+").replaceAll('"', "%22")}&sort=report_date:asc&limit=${limit}&skip=${skip}`;
}

/** Parses one page. Every problem becomes a ProviderError. */
export function parseRecallsPage(raw: string, url: string, product: RecallProduct): RecallsPage {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    throw new ProviderError(P, "invalid_response", "enforcement: body is not JSON", { cause: error });
  }
  const parsed = RecallsPage.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ProviderError(P, "invalid_response", `enforcement: ${issue ? `${issue.path.join(".")} ${issue.message}` : "unexpected shape"}`);
  }
  const m = parsed.data.meta;
  return { recalls: parsed.data.results.map((r) => toRecord(r, product)), total: m.results.total, skip: m.results.skip, lastUpdated: m.last_updated, raw, url };
}

/** Fetches one page of recalls reported in a date range. No matches (openFDA answers 404) is an empty page. */
export async function fetchRecalls(q: RecallQuery, fetchImpl: FetchLike = fetch): Promise<RecallsPage> {
  const url = recallsUrl(q);
  try {
    const { body } = await fetchProviderText(P, url, `${q.product} recalls ${q.reportedFrom} to ${q.reportedTo}`, {
      fetchImpl,
      headers: { Accept: "application/json", "User-Agent": "Orion (private, non-commercial research tool)" },
    });
    return parseRecallsPage(body, url, q.product);
  } catch (error) {
    if (error instanceof ProviderError && error.kind === "not_found") return { recalls: [], total: 0, skip: q.skip ?? 0, lastUpdated: "", raw: "", url };
    throw error;
  }
}

/** The recall's public FDA page, for event links. */
export function recallUrl(r: Pick<RecallRecord, "product" | "eventId">): string {
  return r.product === "device"
    ? `https://www.accessdata.fda.gov/scripts/cdrh/cfdocs/cfRES/res.cfm?start_search=1&event_id=${encodeURIComponent(r.eventId)}`
    : "https://www.fda.gov/drugs/drug-safety-and-availability/enforcement-reports";
}
