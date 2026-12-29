import { z } from "zod";
import { ProviderError } from "@/core/marketdata/errors";
import { fetchProviderText, type FetchLike } from "@/core/marketdata/http";

/**
 * Government contracts, both free and keyless: AusTender (Australian
 * Government, open contracting data, CC BY 3.0 AU) and USAspending (US federal
 * awards, US government data). Early-signal source: a contract that is large
 * next to a company's sales. Layouts checked from GitHub Actions on
 * 2026-12-24 (provider evaluation part "early-signals"). AusTender's rows
 * carry contact names and emails: they are not read or stored.
 */
export const AUSTENDER_PROVIDER_ID = "austender";
export const USASPENDING_PROVIDER_ID = "usaspending";
export const AUSTENDER_ATTRIBUTION = "Source: AusTender, Commonwealth of Australia (Department of Finance), CC BY 3.0 AU";
export const USASPENDING_ATTRIBUTION = "Source: USAspending.gov";

const HEADERS = { Accept: "application/json", "User-Agent": "Orion (private, non-commercial research tool)" };
const Amount = z.string().regex(/^-?\d+(\.\d+)?$/);

/** One contract with one named supplier, as Orion keeps it. */
export interface GovernmentContract {
  readonly provider: typeof AUSTENDER_PROVIDER_ID | typeof USASPENDING_PROVIDER_ID;
  /** Contract notice number (CN...) or USAspending's award id. */
  readonly id: string;
  readonly supplier: string;
  readonly agency: string | null;
  readonly description: string;
  /** Exact decimal text. For US awards, the money committed so far. */
  readonly value: string;
  readonly currency: "AUD" | "USD";
  /** When the register published or last changed the entry. */
  readonly publishedAt: Date;
  readonly signedOn: string | null;
  readonly url: string;
}

export interface ContractsPage {
  readonly contracts: readonly GovernmentContract[];
  /** Address of the next page (AusTender) or null. */
  readonly next: string | null;
  readonly hasMore: boolean;
}

function parseJson(provider: string, raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new ProviderError(provider, "invalid_response", "body is not JSON", { cause: error });
  }
}

function check<T>(provider: string, schema: z.ZodType<T>, json: unknown): T {
  const parsed = schema.safeParse(json);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw new ProviderError(provider, "invalid_response", issue ? `${issue.path.join(".")} ${issue.message}` : "unexpected shape");
}

// --- AusTender ---------------------------------------------------------------

const Releases = z.object({
  releases: z.array(
    z.object({
      date: z.iso.datetime({ offset: true }),
      tag: z.array(z.string().max(50)).default([]),
      parties: z.array(z.object({ name: z.string().max(500).optional(), roles: z.array(z.string().max(50)).default([]) })).default([]),
      contracts: z
        .array(z.object({ id: z.string().min(1).max(100), description: z.string().max(5000).optional(), title: z.string().max(5000).optional(), value: z.object({ currency: z.string().max(3), amount: Amount }).optional() }))
        .default([]),
    }),
  ),
  links: z.object({ next: z.string().max(2000).nullish() }).optional(),
});

const AUSTENDER_HOST = "https://api.tenders.gov.au/";

/** Contracts published between two instants. */
export function austenderUrl(from: Date, to: Date): string {
  const at = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
  return `${AUSTENDER_HOST}ocds/findByDates/contractPublished/${at(from)}/${at(to)}`;
}

/** Parses a page. Amendments, entries without a value and those in another currency are left out. */
export function parseAustender(raw: string): ContractsPage {
  const data = check(AUSTENDER_PROVIDER_ID, Releases, parseJson(AUSTENDER_PROVIDER_ID, raw));
  const contracts: GovernmentContract[] = [];
  for (const r of data.releases) {
    if (!r.tag.includes("contract")) continue;
    const suppliers = r.parties.filter((p) => p.roles.includes("supplier") && p.name);
    // Several suppliers share one value; which one gets what is not said.
    if (suppliers.length !== 1) continue;
    const agency = r.parties.find((p) => p.roles.includes("procuringEntity"))?.name ?? null;
    for (const c of r.contracts) {
      if (c.value?.currency !== "AUD") continue;
      contracts.push({
        provider: AUSTENDER_PROVIDER_ID,
        id: c.id,
        supplier: suppliers[0]!.name!,
        agency,
        description: c.description ?? c.title ?? "no description",
        value: c.value.amount,
        currency: "AUD",
        publishedAt: new Date(r.date),
        signedOn: null,
        url: `https://www.tenders.gov.au/Search/CnAdvancedSearch?SearchFrom=CnSearch&Type=Cn&CnId=${encodeURIComponent(c.id)}`,
      });
    }
  }
  // Only ever follow a link back to the same host.
  const next = data.links?.next?.startsWith(AUSTENDER_HOST) ? data.links.next : null;
  return { contracts, next, hasMore: next !== null };
}

export async function fetchAustender(url: string, fetchImpl: FetchLike = fetch): Promise<ContractsPage> {
  if (!url.startsWith(AUSTENDER_HOST)) throw new ProviderError(AUSTENDER_PROVIDER_ID, "unsupported", "not an AusTender address");
  // Days without a contract, such as public holidays, are answered with an error (seen 2026-12-29); they are an empty page.
  const emptyAware: FetchLike = async (input, init) => {
    const response = await fetchImpl(input, init);
    return response.status === 400 && /no records found/i.test(await response.clone().text()) ? new Response('{"releases":[]}') : response;
  };
  const { body } = await fetchProviderText(AUSTENDER_PROVIDER_ID, url, "contracts published", { fetchImpl: emptyAware, headers: HEADERS });
  return parseAustender(body);
}

// --- USAspending -------------------------------------------------------------

const Awards = z.object({
  results: z.array(
    z.object({
      generated_internal_id: z.string().min(1).max(200),
      "Recipient Name": z.string().max(500).nullable(),
      "Awarding Agency": z.string().max(300).nullable(),
      "Award Amount": z.number().nullable(),
      "Base Obligation Date": z.iso.date().nullable(),
      "Last Modified Date": z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/),
      Description: z.string().max(10_000).nullable(),
    }),
  ),
  page_metadata: z.object({ hasNext: z.boolean() }),
});

const USASPENDING_URL = "https://api.usaspending.gov/api/v2/search/spending_by_award/";

/** Request body: definitive contracts and orders first signed in the window, largest first. */
export function usaspendingQuery(q: { from: string; to: string; minimum: number; page: number }) {
  return {
    filters: { time_period: [{ start_date: q.from, end_date: q.to, date_type: "new_awards_only" }], award_type_codes: ["A", "B", "C", "D"], award_amounts: [{ lower_bound: q.minimum }] },
    fields: ["Award ID", "Recipient Name", "Award Amount", "Awarding Agency", "Base Obligation Date", "Description", "Last Modified Date"],
    page: q.page,
    limit: 100,
    sort: "Award Amount",
    order: "desc",
  };
}

/** Parses a page; awards without a recipient or amount are left out. */
export function parseUsaspending(raw: string): ContractsPage {
  const data = check(USASPENDING_PROVIDER_ID, Awards, parseJson(USASPENDING_PROVIDER_ID, raw));
  const contracts = data.results.flatMap((r): GovernmentContract[] => {
    const amount = r["Award Amount"];
    if (!r["Recipient Name"] || amount === null) return [];
    return [
      {
        provider: USASPENDING_PROVIDER_ID,
        id: r.generated_internal_id,
        supplier: r["Recipient Name"],
        agency: r["Awarding Agency"],
        description: r.Description ?? "no description",
        // JSON numbers: dollars and cents, well inside a double's exact range.
        value: amount.toFixed(2),
        currency: "USD",
        publishedAt: new Date(`${r["Last Modified Date"].slice(0, 10)}T${r["Last Modified Date"].slice(11, 19)}Z`),
        signedOn: r["Base Obligation Date"],
        url: `https://www.usaspending.gov/award/${encodeURIComponent(r.generated_internal_id)}`,
      },
    ];
  });
  return { contracts, next: null, hasMore: data.page_metadata.hasNext };
}

export async function fetchUsaspending(q: Parameters<typeof usaspendingQuery>[0], fetchImpl: FetchLike = fetch): Promise<ContractsPage> {
  // A search, sent as POST; nothing is written.
  const post: FetchLike = (input, init) => fetchImpl(input, { ...init, method: "POST", body: JSON.stringify(usaspendingQuery(q)) });
  const { body } = await fetchProviderText(USASPENDING_PROVIDER_ID, USASPENDING_URL, `awards signed ${q.from} to ${q.to}, page ${q.page}`, { fetchImpl: post, headers: { ...HEADERS, "Content-Type": "application/json" } });
  return parseUsaspending(body);
}
