import { addDays, daysBetween, type PlainDate } from "@/core/finance";
import { fetchSecDocument, fetchSecFilings, type SecFiling } from "@/core/marketdata";
import { htmlText } from "@/core/sources/html-text";
import { filingExhibits, guidanceLines, type GuidanceLines } from "./guidance";
import { announcement, looksLikeResults } from "./recent-filings";
import { readEachUsCompany, type SecCompanies, type SecProblem, type SecReading, type SecReadingOptions } from "./sec-reading";

/** Reads a US company's last two results announcements, and later presentations, for `guidance` (D-173). Nothing is stored. */

/** Two results announcements and room for a late one. */
const PAST_DAYS = 230;
const EXHIBITS_READ = 4;
/** A foreign company's announcements opened to find its last two results; one that buys back shares files every week. */
const FOREIGN_OPENED = 40;
/** Far enough into a 6-K to pass the company's address and contents before its headline. */
const FOREIGN_WORDS = 700;
/** Days that look like results, read until two of them hold a guide. */
const DAYS_READ = 6;
/** A company that reports each quarter has newer results than this. */
const OLD_RESULTS_DAYS = 110;
const LATER_READ = 3;
/** Results of two quarters are never this near each other. */
const LEAST_APART_DAYS = 45;
/** A quarter's results move about this much from one year to the next. */
const NEAR_DAYS = 14;
/** Earlier results opened to find the guide before the newest. */
const BEFORE_READ = 3;
/** A results release and the accounts are often two filings of one day. */
const SAME_DAY_READ = 3;
/** Less text than this is a set of pictures. */
const LEAST_TEXT = 400;

export interface GuidanceSource {
  readonly filedOn: PlainDate;
  readonly documents: readonly (Partial<GuidanceLines> & { readonly type: string; readonly url: string; readonly unreadable?: true })[];
}

export interface CompanyGuidance {
  readonly security: string;
  readonly newest: GuidanceSource;
  /** The guide given a quarter before, to set beside the newest. */
  readonly before: GuidanceSource | null;
  /** Presentations and notices since the newest results. */
  readonly since: readonly GuidanceSource[];
  readonly notFound: readonly string[];
  readonly caution?: string;
}

const PARTS = { guide: "a guide", profitToCash: "a table from profit or operating cash to free cash flow", oneOffCosts: "one-off costs", nextYear: "a word on next year" } as const;
type Part = keyof typeof PARTS;
const ALL = Object.keys(PARTS) as Part[];

export function loadGuidance(companies: SecCompanies, securities: readonly string[], today: PlainDate, options: SecReadingOptions): Promise<(CompanyGuidance | SecProblem)[]> {
  return readEachUsCompany(companies, securities, options, async (security, cik, reading): Promise<CompanyGuidance | SecProblem> => {
    const all = (await reading.paced(() => fetchSecFilings(reading.sec, cik, addDays(today, -PAST_DAYS)))).data;
    const filings = all.filter((f) => f.form === "8-K");
    const results = filings.filter((f) => f.items.includes("2.02"));
    const newest = results[0];
    if (!newest) return foreignGuidance(security, all.filter((f) => f.form === "6-K"), today, reading);
    const later = filings.filter((f) => f.filingDate > newest.filingDate && f.items.some((i) => i === "7.01" || i === "8.01")).slice(0, LATER_READ);

    const now = await readSource(newest, ALL, reading);
    // A results filing can be an early look with no guide in it: then the guide to compare with is one further back.
    let old: GuidanceSource | null = null;
    for (const f of results.slice(1, 1 + BEFORE_READ)) {
      const source = await readSource(f, ["guide"], reading);
      old ??= source;
      if (source.documents.some((d) => d.guide?.some((l) => GUIDE_FIGURE.test(l)))) {
        old = source;
        break;
      }
    }
    const since: GuidanceSource[] = [];
    for (const f of later) since.push(await readSource(f, ["guide", "nextYear"], reading));
    return assemble(security, now, old, since);
  });
}

/** A figure under a heading or among other lines, or in one long line: a word such as "forecast" alone also stands in accounts and risk lists. */
const hasGuide = (s: GuidanceSource): boolean =>
  s.documents.some((d) => {
    const figures = (d.guide ?? []).filter((l) => GUIDE_FIGURE.test(l));
    return figures.length > 0 && (d.guide!.length > 1 || figures[0]!.length > LONG_LINE);
  });
const GUIDE_FIGURE = /\d\s?%|(\$|€|£|¥)\s?\d|\b(million|billion)\b/i;
const LONG_LINE = 300;

/** Older filings, those about one quarter back first, then half a year back, for companies that report twice a year. */
function nearestResults(filings: readonly SecFiling[], day: PlainDate): SecFiling[] {
  const off = (f: SecFiling) => {
    const ago = daysBetween(f.filingDate, day);
    return Math.min(Math.abs(ago - 91), Math.abs(ago - 182) + NEAR_DAYS);
  };
  return filings.filter((f) => daysBetween(f.filingDate, day) >= LEAST_APART_DAYS).toSorted((a, b) => off(a) - off(b));
}

/** A foreign company's results, found by their first words; everything it filed on those days is read. */
async function foreignGuidance(security: string, filings: readonly SecFiling[], today: PlainDate, reading: SecReading): Promise<CompanyGuidance | SecProblem> {
  const readDay = async (day: PlainDate): Promise<GuidanceSource> => {
    const documents: GuidanceSource["documents"][number][] = [];
    for (const f of filings.filter((x) => x.filingDate === day).slice(0, SAME_DAY_READ)) documents.push(...(await readSource(f, ALL, reading)).documents);
    return { filedOn: day, documents };
  };
  const read: GuidanceSource[] = [];
  /** Opens announcements one by one until this many days hold a guide. */
  const look = async (among: readonly SecFiling[], guides: number) => {
    for (const f of among.slice(0, FOREIGN_OPENED)) {
      if (read.length >= DAYS_READ || read.filter(hasGuide).length >= guides) return;
      if (read.some((s) => s.filedOn === f.filingDate)) continue;
      const { opensWith, attachments } = await announcement(f, true, reading, FOREIGN_WORDS);
      if (looksLikeResults(opensWith ?? attachments?.[0]?.opensWith ?? "")) read.push(await readDay(f.filingDate));
    }
  };
  await look(filings, 1);
  const newest = read.find(hasGuide);
  // A company can file something every day, so the guide before is looked for around the day it was due.
  if (newest) await look(nearestResults(filings, newest.filedOn), 2);
  if (read.length === 0) return { security, problem: "No results announcement found at SEC in the last seven months. For a foreign company look through list_recent_filings, or its own website." };
  // First words that name a quarter can belong to other news, and full accounts follow the results weeks later. The ones with a guide are the results.
  const at = Math.max(read.findIndex(hasGuide), 0);
  const old = read.slice(at + 1).find(hasGuide);
  const answer = assemble(security, read[at]!, old ? { filedOn: old.filedOn, documents: old.documents.map(({ type, url, unreadable, guideYear, guide }) => ({ type, url, ...(unreadable ? { unreadable } : {}), ...(guide ? { guideYear, guide } : {}) })) } : null, read.slice(0, at));
  return addDays(read[at]!.filedOn, OLD_RESULTS_DAYS) < today ? { ...answer, caution: "These are the newest results found, and they are over three months old. The company may report only twice a year, or newer results were not recognised: check list_recent_filings." } : answer;
}

function assemble(security: string, now: GuidanceSource, old: GuidanceSource | null, since: readonly GuidanceSource[]): CompanyGuidance {
  const yearsOf = (s: GuidanceSource) => s.documents.flatMap((d) => d.guideYear ?? []);
  // An early guide for next year, given after the results, is a word on next year too.
  const early = since.some((s) => yearsOf(s).some((y) => y > Math.max(...yearsOf(now)) && yearsOf(now).length > 0));
  // Some guides end with a section on next year: "Full Year 2027 Considerations".
  const ahead = now.documents.some((d) => d.guide?.some((l) => l.length < 80 && new RegExp(`\\b(FY ?|(full|fiscal)[- ]year )${d.guideYear! + 1}\\b`, "i").test(l)));
  const found = (part: Part) => (part === "nextYear" && (early || ahead)) || [now, ...since].some((s) => s.documents.some((d) => (d[part]?.length ?? 0) > 0));
  return {
    security,
    newest: now,
    before: old,
    since: since.filter((s) => s.documents.length > 0),
    notFound: [...ALL.filter((p) => !found(p)).map((p) => PARTS[p]), ...(old?.documents.some((d) => d.guide?.length) ? [] : ["the guide before this one"])],
  };
}

async function readSource(filing: SecFiling, parts: readonly Part[], { sec, optional }: SecReading): Promise<GuidanceSource> {
  const index = `${filing.url.slice(0, filing.url.lastIndexOf("/") + 1)}${filing.accessionNumber}-index.htm`;
  const page = await optional(() => fetchSecDocument(sec, index));
  const documents: GuidanceSource["documents"][number][] = [];
  const exhibits = page === null ? [] : filingExhibits(page, index).slice(0, EXHIBITS_READ);
  // A 6-K can hold its news itself.
  for (const exhibit of exhibits.length === 0 && filing.form === "6-K" ? [{ type: "6-K", url: filing.url }] : exhibits) {
    const html = /\.html?$/i.test(exhibit.url) ? await optional(() => fetchSecDocument(sec, exhibit.url)) : null;
    const lines = html === null ? [] : htmlText(html, exhibit.url).lines;
    if (lines.reduce((n, l) => n + l.length, 0) < LEAST_TEXT) {
      documents.push({ ...exhibit, unreadable: true });
      continue;
    }
    const found = guidanceLines(lines, Number(filing.filingDate.slice(0, 4)));
    const kept = Object.fromEntries(parts.filter((p) => found[p].length > 0).map((p) => [p, found[p]]));
    documents.push({ ...exhibit, ...(kept.guide ? { guideYear: found.guideYear } : {}), ...kept });
  }
  return { filedOn: filing.filingDate, documents };
}
