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

/** A release starts with labels and contacts, so the first words that say something. */
export function openingWords(lines: readonly string[]): string {
  const text = lines
    .filter((l) => !/^(exhibit\s*)?\(?99(\.\d+)?\)?$|^(ex-?99\S*|exhibit 99\S*|for immediate release:?|(news|press) release|document)$/i.test(l.trim()))
    .slice(0, 12)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > OPENING_CHARS ? `${text.slice(0, OPENING_CHARS).replace(/\s\S*$/, "")} …` : text;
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

async function announcement(filing: SecFiling, open: boolean, { sec, optional }: SecReading): Promise<RecentFiling> {
  const about = filing.items.filter((i) => i !== ATTACHED).map((i) => ITEMS[i] ?? `item ${i}`);
  const base = { form: filing.form, filedOn: filing.filingDate, ...(about.length > 0 ? { about } : {}), url: filing.url };
  if (!open) return { ...base, notOpened: true };
  const index = `${filing.url.slice(0, filing.url.lastIndexOf("/") + 1)}${filing.accessionNumber}-index.htm`;
  const page = await optional(() => fetchSecDocument(sec, index));
  if (page === null) return { ...base, notOpened: true };
  const attachments: NonNullable<RecentFiling["attachments"]>[number][] = [];
  for (const [i, exhibit] of filingExhibits(page, index).slice(0, EXHIBITS_SHOWN).entries()) {
    // The first one tells what the filing is about; the rest are its slides and tables.
    const html = i === 0 && /\.html?$/i.test(exhibit.url) ? await optional(() => fetchSecDocument(sec, exhibit.url)) : null;
    const opensWith = html === null ? "" : openingWords(htmlText(html, exhibit.url).lines);
    attachments.push({ ...exhibit, ...(opensWith ? { opensWith } : {}) });
  }
  return { ...base, ...(attachments.length > 0 ? { attachments } : {}) };
}
