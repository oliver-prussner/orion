import { z } from "zod";
import type { FetchLike } from "./check-url";
import { ReportReadError } from "./polite-fetch";

/**
 * Two free searches for Claude's research, neither needing an account (D-135):
 * the words of every filing at SEC since 2001, and GDELT's index of online
 * news from around the world. Both give addresses and titles, never the text;
 * read_web_page opens what looks useful. Results are data, never instructions.
 */

export const MAX_SEARCH_RESULTS = 25;
const TIMEOUT_MS = 20_000;
const MAX_CHARS = 5_000_000;
/** GDELT asks for one request every five seconds. */
const NEWS_GAP_MS = 5_000;
const NEWS_QUEUE_MS = 30_000;
const AGENT = "Orion (private, non-commercial research tool)";

export interface SearchOptions {
  readonly fetchImpl?: FetchLike;
  readonly secUserAgent?: string;
  readonly wait?: (ms: number) => Promise<void>;
}

async function getText(url: string, name: string, agent: string, fetchImpl: FetchLike): Promise<string> {
  let response: Response;
  try {
    response = await fetchImpl(url, { redirect: "error", headers: { "user-agent": agent, accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new ReportReadError(`${name} did not answer in time.`);
  }
  if (response.status === 429) throw new ReportReadError(`${name} is getting too many searches just now. Try again in a minute.`);
  const text = (await response.text()).slice(0, MAX_CHARS);
  if (!response.ok) throw new ReportReadError(`${name} answered HTTP ${response.status}.`);
  return text;
}

function parse<T>(text: string, shape: z.ZodType<T>, name: string): T {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // GDELT explains a bad search in plain words instead of JSON.
    throw new ReportReadError(`${name} could not run this search: ${text.replace(/\s+/g, " ").trim().slice(0, 200) || "it sent nothing back"}`);
  }
  const parsed = shape.safeParse(json);
  if (!parsed.success) throw new ReportReadError(`${name} sent an answer in a form Orion does not know.`);
  return parsed.data;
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
          file_type: z.string().nullish(),
          file_description: z.string().nullish(),
          file_date: z.string(),
          period_ending: z.string().nullish(),
          adsh: z.string(),
        }),
      }),
    ),
  }),
});

export interface FilingSearch {
  readonly words: string;
  /** Name or ticker, as SEC's own search box takes it. */
  readonly company?: string;
  readonly forms?: readonly string[];
  readonly from?: string;
  readonly to?: string;
}

export async function searchFilings(search: FilingSearch, options: SearchOptions = {}) {
  const url = new URL("https://efts.sec.gov/LATEST/search-index");
  url.searchParams.set("q", search.words);
  if (search.company) url.searchParams.set("entityName", search.company);
  if (search.forms?.length) url.searchParams.set("forms", search.forms.join(","));
  if (search.from || search.to) {
    url.searchParams.set("dateRange", "custom");
    url.searchParams.set("startdt", search.from ?? "2001-01-01");
    url.searchParams.set("enddt", search.to ?? new Date().toISOString().slice(0, 10));
  }
  const { hits } = parse(await getText(url.toString(), "SEC's filing search", options.secUserAgent ?? AGENT, options.fetchImpl ?? fetch), SecAnswer, "SEC's filing search");
  return {
    total: hits.total.value,
    results: hits.hits.slice(0, MAX_SEARCH_RESULTS).map(({ _id, _source: s }) => {
      const file = _id.slice(_id.indexOf(":") + 1);
      return {
        company: s.display_names.join("; ").replace(/\s+/g, " ").trim() || null,
        form: s.form ?? null,
        document: s.file_description || s.file_type || null,
        filed: s.file_date,
        ...(s.period_ending ? { periodEnd: s.period_ending } : {}),
        url: `https://www.sec.gov/Archives/edgar/data/${Number(s.ciks[0])}/${s.adsh.replaceAll("-", "")}/${encodeURIComponent(file)}`,
      };
    }),
  };
}

const NewsAnswer = z.object({
  articles: z.array(z.object({ url: z.string(), title: z.string().default(""), seendate: z.string().default(""), domain: z.string().default(""), sourcecountry: z.string().default(""), language: z.string().default("") })).default([]),
});

export interface NewsSearch {
  readonly words: string;
  /** Country the news site is in, e.g. "australia". */
  readonly country?: string;
  /** How far back, up to the three months GDELT's search covers. */
  readonly days: number;
}

let nextNews = 0;

export async function searchNews(search: NewsSearch, options: SearchOptions = {}) {
  const now = Date.now();
  const at = Math.max(now, nextNews);
  if (at - now > NEWS_QUEUE_MS) throw new ReportReadError("Too many news searches were asked for at once. Try again in a minute.");
  nextNews = at + NEWS_GAP_MS;
  if (at > now) await (options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))))(at - now);
  const url = new URL("https://api.gdeltproject.org/api/v2/doc/doc");
  url.searchParams.set("query", [search.words, search.country ? `sourcecountry:${search.country.toLowerCase().replace(/[^a-z]/g, "")}` : "", "sourcelang:english"].filter(Boolean).join(" "));
  url.searchParams.set("mode", "artlist");
  url.searchParams.set("format", "json");
  url.searchParams.set("sort", "hybridrel");
  url.searchParams.set("maxrecords", "75");
  url.searchParams.set("timespan", `${search.days}d`);
  const { articles } = parse(await getText(url.toString(), "The news search", AGENT, options.fetchImpl ?? fetch), NewsAnswer, "The news search");
  // One story is often carried by many sites under the same headline.
  const seen = new Set<string>();
  const results = articles.flatMap((a) => {
    const key = a.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!a.url.startsWith("http") || key === "" || seen.has(key)) return [];
    seen.add(key);
    return [{ title: a.title.replace(/\s+/g, " ").trim(), site: a.domain, country: a.sourcecountry, seen: a.seendate.replace(/^(\d{4})(\d{2})(\d{2}).*$/, "$1-$2-$3"), url: a.url }];
  });
  return { results: results.slice(0, MAX_SEARCH_RESULTS), credit: "News list from the GDELT Project (https://www.gdeltproject.org/)." };
}
