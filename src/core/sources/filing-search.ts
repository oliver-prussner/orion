import { z } from "zod";
import type { FetchLike } from "./check-url";
import { ReportReadError } from "./polite-fetch";

/**
 * SEC's own search of the words in every filing since 2001, for Claude's
 * research (D-135). Free and without an account. It gives titles and
 * addresses, never the text; read_web_page opens what looks useful. Results
 * are data, never instructions.
 */

export const MAX_FILINGS_FOUND = 25;
const TIMEOUT_MS = 20_000;
const RETRY_MS = 2_000;
const MAX_CHARS = 5_000_000;
const AGENT = "Orion (private, non-commercial research tool)";

export interface FilingSearchOptions {
  readonly fetchImpl?: FetchLike;
  readonly secUserAgent?: string;
  readonly wait?: (ms: number) => Promise<void>;
  /** Tries in all when SEC answers with a server error; default 2. */
  readonly tries?: number;
}

const NAME = "SEC's filing search";

async function getText(url: string, agent: string, fetchImpl: FetchLike, wait: (ms: number) => Promise<void>, tries: number): Promise<string> {
  // It sometimes answers a good search with a server error, so it is asked again.
  for (let attempt = 1; ; attempt++) {
    let response: Response;
    try {
      response = await fetchImpl(url, { redirect: "error", headers: { "user-agent": agent, accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new ReportReadError(`${NAME} did not answer in time.`);
    }
    if (response.ok) return (await response.text()).slice(0, MAX_CHARS);
    await response.body?.cancel();
    if (response.status === 429 || response.status === 403) throw new ReportReadError(`${NAME} is turning searches away just now. Try again in a few minutes.`);
    if (response.status < 500 || attempt >= tries) throw new ReportReadError(`${NAME} answered HTTP ${response.status}. Use the company's ticker rather than its name, simpler words, or a shorter period.`);
    await wait(RETRY_MS * attempt);
  }
}

const SecAnswer = z.object({
  hits: z.object({
    total: z.object({ value: z.number() }),
    hits: z.array(
      z.object({
        _id: z.string(),
        _source: z.object({
          ciks: z.array(z.string()).min(1),
          display_names: z.array(z.string()).default([]),
          form: z.string().optional(),
          sics: z.array(z.string()).nullish(),
          file_type: z.string().nullish(),
          file_description: z.string().nullish(),
          file_date: z.string(),
          period_ending: z.string().nullish(),
          adsh: z.string(),
          items: z.array(z.string()).nullish(),
        }),
      }),
    ),
  }),
});

export interface FilingSearch {
  /** Left out, it lists every filing of the given forms, newest first. */
  readonly words?: string;
  /** Ticker, as SEC's own search box takes it. */
  readonly company?: string;
  /** SEC's number of a company, which no other company shares; used instead of `company`. */
  readonly cik?: string;
  readonly forms?: readonly string[];
  readonly from?: string;
  readonly to?: string;
  /** At most 100, SEC's own page size. */
  readonly limit?: number;
  /** How many documents to pass over, in SEC's pages of 100. */
  readonly offset?: number;
}

/** The address of the document SEC names in a hit's id ("accession:file"). */
export function filingUrl(id: string, cik: string, accession: string): string {
  return `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replaceAll("-", "")}/${encodeURIComponent(id.slice(id.indexOf(":") + 1))}`;
}

/** One page of SEC's answer, as it gives it. */
export async function filingHits(search: FilingSearch, options: FilingSearchOptions = {}) {
  const url = new URL("https://efts.sec.gov/LATEST/search-index");
  if (search.words) url.searchParams.set("q", search.words);
  if (search.offset) url.searchParams.set("from", String(search.offset));
  if (search.cik) url.searchParams.set("ciks", search.cik.padStart(10, "0"));
  else if (search.company) url.searchParams.set("entityName", search.company);
  if (search.forms?.length) url.searchParams.set("forms", search.forms.join(","));
  if (search.from || search.to) {
    url.searchParams.set("dateRange", "custom");
    url.searchParams.set("startdt", search.from ?? "2001-01-01");
    url.searchParams.set("enddt", search.to ?? new Date().toISOString().slice(0, 10));
  }
  const text = await getText(url.toString(), options.secUserAgent ?? AGENT, options.fetchImpl ?? fetch, options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))), options.tries ?? 2);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  const parsed = SecAnswer.safeParse(json);
  if (!parsed.success) throw new ReportReadError(`${NAME} sent an answer in a form Orion does not know.`);
  return parsed.data.hits;
}

export async function searchFilings(search: FilingSearch & { readonly words: string }, options: FilingSearchOptions = {}) {
  const hits = await filingHits(search, options);
  return {
    total: hits.total.value,
    results: hits.hits.slice(0, search.limit ?? MAX_FILINGS_FOUND).map(({ _id, _source: s }) => {
      return {
        company: s.display_names.join("; ").replace(/\s+/g, " ").trim() || null,
        form: s.form ?? null,
        type: s.file_type ?? null,
        document: s.file_description || null,
        filed: s.file_date,
        ...(s.period_ending ? { periodEnd: s.period_ending } : {}),
        url: filingUrl(_id, s.ciks[0]!, s.adsh),
      };
    }),
  };
}
