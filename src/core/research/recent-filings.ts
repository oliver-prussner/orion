import { addDays, type PlainDate } from "@/core/finance";
import { fetchSecDocument, fetchSecFilings, type SecFiling } from "@/core/marketdata";
import { htmlText } from "@/core/sources/html-text";
import { EVENT_ITEMS } from "./capital-check";
import { filingExhibits } from "./guidance";
import { readEachUsCompany, type SecCompanies, type SecProblem, type SecReading, type SecReadingOptions } from "./sec-reading";

/**
 * A company's newest filings, straight from SEC's own list of them (D-176):
 * its reports, and each announcement with the releases and slides attached.
 * SEC's word search misses releases and fails at times; this list does not
 * depend on it. Nothing is stored.
 */

const REPORT = /^(10-Q|10-K|10-KT|20-F|40-F)(\/A)?$/;
const NEWS = /^(8-K|6-K)(\/A)?$/;
/** Announcements opened for their attachments; a bank can file more than a hundred. */
export const NEWS_OPENED = 12;
const LISTED = 40;
const EXHIBITS_SHOWN = 4;
const OPENING_CHARS = 260;
const RESULTS = "2.02";

/** What an 8-K is about, by its item numbers. */
const ITEMS: Readonly<Record<string, string>> = {
  ...EVENT_ITEMS,
  "2.02": "results",
  "2.05": "costs of closing or cutting",
  "4.01": "changed auditor",
  "5.02": "directors, executives or their pay",
  "5.07": "votes at a meeting",
  "7.01": "shown to investors",
};
/** Only says that files are attached. */
const ATTACHED = "9.01";

export interface RecentFiling {
  readonly form: string;
  readonly filedOn: PlainDate;
  /** The last day a report covers. */
  readonly periodEnd?: PlainDate;
  readonly about?: readonly string[];
  readonly url: string;
  readonly attachments?: readonly { readonly type: string; readonly url: string; readonly opensWith?: string }[];
  /** The first words of a 6-K with its news in the filing itself. */
  readonly opensWith?: string;
  /** Its attachments were not looked up, or could not be. */
  readonly notOpened?: true;
}

export interface RecentFilings {
  readonly security: string;
  readonly newestResults: PlainDate | null;
  readonly filings: readonly RecentFiling[];
  /** Older ones in the period that were left out. */
  readonly leftOut?: number;
}

/** A 6-K carries no label, so its first words must name the period it reports on. */
const PERIOD_RESULTS = /\b(q[1-4]|[1-3]q|h[12]|(first|second|third|fourth)[- ]quarter|(first|second)[- ]half|half[- ]year(ly)?|interim (report|results|financial|condensed|consolidated)|(three|six|nine|twelve)[- ]months?|full[- ]year)\b/i;
const NOT_RESULTS = /\b(repurchase|buy-?back|to (announce|report|release|host|hold)|will (announce|report|release|host|hold)|date (of|for)|conference call details|annual general meeting|dividend)\b/i;
/** True when the first words of a foreign company's 6-K are those of its results. */
export const looksLikeResults = (words: string): boolean => PERIOD_RESULTS.test(words) && !NOT_RESULTS.test(words.slice(0, 140));

/** SEC's own label ("EX-99.1 2 release.htm") and the labels companies put on top. */
const LABEL = /^((ex-?|exhibit\s*)?\(?99(\.\d+)?\)?|for immediate release:?|(news|press) release|document|(ex-99\S*|6-k(\/a)?)( \d+)? \S+\.html?)$/i;
/** The last lines of the form printed on top of every 6-K. */
const FORM_END = /form 40-f|12g3-?2\(b\)|12g-32\(b\)|regulation s-t rule 101/i;
const FORM_LINES = 60;

/** The first words that say something. */
export function openingWords(lines: readonly string[], chars = OPENING_CHARS): string {
  const form = lines.slice(0, FORM_LINES).findLastIndex((l) => FORM_END.test(l));
  const text = lines
    .slice(form + 1)
    .filter((l) => !LABEL.test(l.trim()) && !/^[\W_]*$/.test(l))
    .slice(0, 40)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
    // Often on one line with the headline.
    .replace(/^(EX-99\S* \d+ \S+\.html? )?((EX-|Exhibit )99\S* )?/i, "");
  return text.length > chars ? `${text.slice(0, chars).replace(/\s\S*$/, "")} …` : text;
}

export function loadRecentFilings(companies: SecCompanies, securities: readonly string[], today: PlainDate, days: number, options: SecReadingOptions): Promise<(RecentFilings | SecProblem)[]> {
  return readEachUsCompany(companies, securities, options, async (security, cik, reading): Promise<RecentFilings> => {
    const all = (await reading.paced(() => fetchSecFilings(reading.sec, cik, addDays(today, -days)))).data.filter((f) => REPORT.test(f.form) || NEWS.test(f.form));
    const news = all.filter((f) => NEWS.test(f.form));
    // Results first: they are what a company with a hundred notices must not lose.
    const opened = new Set([...news.filter((f) => f.items.includes(RESULTS)), ...news.filter((f) => !f.items.includes(RESULTS))].slice(0, NEWS_OPENED));
    const kept = all.filter((f, i) => i < LISTED || opened.has(f) || REPORT.test(f.form));
    const filings: RecentFiling[] = [];
    for (const f of kept) filings.push(REPORT.test(f.form) ? { form: f.form, filedOn: f.filingDate, ...(f.reportDate ? { periodEnd: f.reportDate } : {}), url: f.url } : await announcement(f, opened.has(f), reading));
    return { security, newestResults: news.find((f) => f.items.includes(RESULTS))?.filingDate ?? null, filings, ...(kept.length < all.length ? { leftOut: all.length - kept.length } : {}) };
  });
}

/** One announcement with its attachments; `open` false only lists it. */
export async function announcement(filing: SecFiling, open: boolean, { sec, optional }: SecReading, chars = OPENING_CHARS): Promise<RecentFiling> {
  const about = filing.items.filter((i) => i !== ATTACHED).map((i) => ITEMS[i] ?? `item ${i}`);
  const base = { form: filing.form, filedOn: filing.filingDate, ...(about.length > 0 ? { about } : {}), url: filing.url };
  if (!open) return { ...base, notOpened: true };
  const index = `${filing.url.slice(0, filing.url.lastIndexOf("/") + 1)}${filing.accessionNumber}-index.htm`;
  const page = await optional(() => fetchSecDocument(sec, index));
  if (page === null) return { ...base, notOpened: true };
  const attachments: NonNullable<RecentFiling["attachments"]>[number][] = [];
  for (const [i, exhibit] of filingExhibits(page, index).slice(0, EXHIBITS_SHOWN).entries()) {
    // The first one tells what the filing is about; the rest are its slides and tables.
    const opensWith = i === 0 ? await opening(exhibit.url) : "";
    attachments.push({ ...exhibit, ...(opensWith ? { opensWith } : {}) });
  }
  if (attachments.length > 0) return { ...base, attachments };
  const opensWith = filing.form.startsWith("6-K") ? await opening(filing.url) : "";
  return { ...base, ...(opensWith ? { opensWith } : {}) };

  async function opening(url: string): Promise<string> {
    const html = /\.html?$/i.test(url) ? await optional(() => fetchSecDocument(sec, url)) : null;
    return html === null ? "" : openingWords(htmlText(html, url).lines, chars);
  }
}
