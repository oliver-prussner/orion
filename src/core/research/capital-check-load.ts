import { addDays, type Decimal, type PlainDate } from "@/core/finance";
import { fetchSecDocument, fetchSecFilings, fetchSecInstance, type SecFiling } from "@/core/marketdata";
import { htmlText } from "@/core/sources/html-text";
import { averageBasicCount, CAPITAL_GROUPS, capitalFigures, coverCount, dealQuotes, EVENT_ITEMS, hasAmount, isDealNews, laterFilings, releaseQuotes, reportQuotes, sharesBeyondCover, SHOWN, SPLIT_WORDS, trailingYear, type CapitalFigures, type CapitalGroup, type CapitalLine, type CoverCount, type Quote, type TrailingYear } from "./capital-check";
import { filingExhibits } from "./guidance";
import { openingWords } from "./recent-filings";
import { readEachUsCompany, type SecCompanies, type SecReading, type SecReadingOptions } from "./sec-reading";

/** Reads one US company's newest reports and later filings from SEC for `capital-check` (D-171). Nothing is stored: SEC keeps it all. */

/** Far enough back for last year's annual report. */
const PAST_DAYS = 480;
const MOST_READ = 8;
/** Notices to investors opened to see whether they announce a deal. */
const SHOWN_READ = 5;
/** A company that reports each quarter has a newer report than this. */
const OLD_REPORT_DAYS = 140;

const REPORT = /^(10-Q|10-K|10-KT|20-F|40-F)$/;
const ANNUAL = /^(10-K|10-KT|20-F|40-F)$/;

export interface CapitalSheet {
  readonly security: string;
  readonly report: { readonly form: string; readonly balanceDay: PlainDate; readonly filedOn: PlainDate; readonly url: string; readonly old: boolean };
  readonly cover: CoverCount | null;
  readonly averageBasic: Decimal | null;
  readonly beyondCover: Decimal | null;
  readonly figures: CapitalFigures;
  /** Groups the newest report leaves out, taken from the last annual report. */
  readonly fromAnnual: { readonly balanceDay: PlainDate; readonly url: string; readonly groups: readonly CapitalGroup[] } | null;
  readonly trailing: TrailingYear | null;
  readonly quotes: readonly Quote[];
  readonly later: readonly { readonly form: string; readonly filedOn: PlainDate; readonly about: readonly string[]; readonly url: string; readonly quotes: readonly string[]; readonly read: boolean; readonly split: boolean }[];
  /** A foreign company's other notices: unread, without an amount, or repeating a newer one, as buy-back reports do each week. */
  readonly foreignNotices: number;
  readonly notFound: readonly string[];
}

export type CapitalResult = CapitalSheet | { readonly security: string; readonly problem: string };

export interface CapitalOptions extends SecReadingOptions {
  /** Only what a first screen of many companies needs: no quotes, and later filings listed but opened only where a split may be. */
  readonly brief?: boolean;
}

const GROUP_WORDS: Readonly<Record<CapitalGroup, string>> = {
  warrants: "warrants",
  options: "staff options",
  unvestedShares: "unvested staff shares",
  conversionTerms: "conversion prices of notes or preferred shares",
  preferredShares: "preferred shares",
  leftOutOfDilutedCount: "shares left out of the diluted count",
  cash: "cash",
  loans: "loans",
  loanTerms: "loan amounts and rates",
  leases: "leases",
  soldReceivables: "bills sold to a bank",
  otherClaims: "outside owners, preferred, royalty, lawsuit or purchase claims",
};

export async function loadCapitalSheets(companies: SecCompanies, securities: readonly string[], today: PlainDate, options: CapitalOptions): Promise<CapitalResult[]> {
  return readEachUsCompany(companies, securities, options, (security, cik, sec) => readSheet(security, cik, sec, today, options.brief ?? false));
}

async function readSheet(security: string, cik: string, { sec, paced, optional }: SecReading, today: PlainDate, brief: boolean): Promise<CapitalResult> {
  const filings = (await paced(() => fetchSecFilings(sec, cik, addDays(today, -PAST_DAYS)))).data;
  const report = filings.find((f) => REPORT.test(f.form) && f.reportDate !== null);
  if (!report) return { security, problem: "No annual or quarterly report in the last 16 months." };
  const balanceDay = report.reportDate!;
  const facts = await paced(() => fetchSecInstance(sec, report.url));
  const annual = ANNUAL.test(report.form) ? report : filings.find((f) => ANNUAL.test(f.form) && f.reportDate !== null);
  // An older annual report only fills blanks, so a sheet stands without it.
  const annualFacts = annual === report ? facts : annual ? await optional(() => fetchSecInstance(sec, annual.url)) : null;

  const newest = capitalFigures(facts, balanceDay);
  const older = annual && annual !== report && annualFacts ? capitalFigures(annualFacts, annual.reportDate!, newest.repaid) : null;
  // What a quarterly report may leave out: staff shares, warrants and loan terms in full. A blank for cash or loans stays one.
  const filled = older ? (["warrants", "options", "unvestedShares", "conversionTerms", "loanTerms", "leases"] as const).filter((g) => newest.groups[g].length === 0 && older.groups[g].length > 0) : [];
  const groups = { ...newest.groups, ...Object.fromEntries(filled.map((g) => [g, older!.groups[g]])) };

  const text = brief ? null : await optional(() => fetchSecDocument(sec, report.url));
  const later: CapitalSheet["later"][number][] = [];
  let reads = 0;
  let shownReads = 0;
  for (const { filing, about } of laterFilings(filings, balanceDay, report.accessionNumber)) {
    if (about.includes(SHOWN)) {
      // Listed only when its press release is about a deal; a quick look over many companies has no time to find out.
      const release = brief || shownReads++ >= SHOWN_READ ? null : await releaseOf(filing);
      if (release && isDealNews(release.headline)) later.push({ form: filing.form, filedOn: filing.filingDate, about, url: release.url, quotes: releaseQuotes(release.headline, release.lines), read: true, split: SPLIT_WORDS.test(release.headline) });
      continue;
    }
    const wanted = !brief || about.includes(EVENT_ITEMS["5.03"]!) || about.includes(EVENT_ITEMS["3.03"]!);
    const lines = wanted && reads < MOST_READ && /\.html?$/i.test(filing.url) ? await linesOf(filing) : null;
    if (lines) reads++;
    const own = lines ? dealQuotes(filing.form, lines) : [];
    // Some reports only point to the press release for the amounts.
    const release = !brief && lines && /^8-K/.test(filing.form) && !own.some(hasAmount) ? await releaseOf(filing) : null;
    const quotes = release && isDealNews(release.headline) ? [...own, ...releaseQuotes(release.headline, release.lines)] : own;
    later.push({ form: filing.form, filedOn: filing.filingDate, about, url: filing.url, quotes, read: lines !== null, split: lines?.some((l) => SPLIT_WORDS.test(l)) ?? false });
  }

  const said = new Set<string>();
  const shown = later.filter((f) => !f.form.startsWith("6-K") || f.split || f.quotes.filter((q) => !said.has(q) && said.add(q)).length > 0);
  const cover = coverCount(facts);
  const averageBasic = averageBasicCount(facts, balanceDay);
  const trailing = annualFacts ? trailingYear(facts, annualFacts, balanceDay) : null;
  return {
    security,
    report: { form: report.form, balanceDay, filedOn: report.filingDate, url: report.url, old: addDays(balanceDay, OLD_REPORT_DAYS) < today },
    cover,
    averageBasic,
    beyondCover: sharesBeyondCover(cover, averageBasic),
    figures: { ...newest, groups },
    fromAnnual: filled.length > 0 ? { balanceDay: annual!.reportDate!, url: annual!.url, groups: filled } : null,
    trailing,
    quotes: text ? reportQuotes(htmlText(text, report.url).lines) : [],
    later: shown,
    foreignNotices: later.length - shown.length,
    notFound: [
      ...(cover ? [] : ["the share count on the cover"]),
      ...CAPITAL_GROUPS.filter((g) => groups[g].length === 0).map((g) => GROUP_WORDS[g]),
      ...(trailing ? [] : ["cash flow over the last twelve months"]),
      ...(text || brief ? [] : ["the report's own text, so nothing was quoted from it"]),
    ],
  };

  async function releaseOf(filing: SecFiling): Promise<{ readonly url: string; readonly headline: string; readonly lines: readonly string[] } | null> {
    const index = `${filing.url.slice(0, filing.url.lastIndexOf("/") + 1)}${filing.accessionNumber}-index.htm`;
    const page = await optional(() => fetchSecDocument(sec, index));
    const url = page === null ? undefined : filingExhibits(page, index).find((e) => /\.html?$/i.test(e.url))?.url;
    const html = url ? await optional(() => fetchSecDocument(sec, url)) : null;
    if (!url || html === null) return null;
    const { lines } = htmlText(html, url);
    return { url, headline: openingWords(lines), lines };
  }

  async function linesOf(filing: SecFiling): Promise<readonly string[] | null> {
    const html = await optional(() => fetchSecDocument(sec, filing.url));
    return html === null ? null : htmlText(html, filing.url).lines;
  }
}

const lineView = (l: CapitalLine) => ({ what: l.what, ...(l.of ? { of: l.of } : {}), value: l.value.toString(), ...(l.unit && l.unit !== "pure" ? { unit: l.unit } : {}) });

/** Groups where the parts matter as much as the total: each warrant has its own price. */
const KEEPS_PARTS: ReadonlySet<CapitalGroup> = new Set(["warrants", "unvestedShares", "conversionTerms"]);
/** Left to the full sheet. */
const FULL_ONLY: ReadonlySet<CapitalGroup> = new Set(["loanTerms", "leftOutOfDilutedCount"]);

/** The same for many companies at once: totals, warrants and what was filed since, a line each. */
export function capitalSheetBrief(sheet: CapitalSheet) {
  const full = capitalSheetView(sheet);
  const line = (l: CapitalLine) => `${l.what}${l.of ? ` (${l.of})` : ""}: ${l.value.toString()}${l.unit && /^[A-Z]{3}(\/|$)/.test(l.unit) && !l.unit.startsWith("USD") ? ` ${l.unit}` : ""}`;
  const lines = CAPITAL_GROUPS.filter((g) => !FULL_ONLY.has(g)).flatMap((g) => {
    const all = sheet.figures.groups[g];
    const totals = all.filter((l) => l.of === null);
    const shown = KEEPS_PARTS.has(g) || totals.length === 0 ? all : totals;
    return shown.length > 0 ? [[g, shown.map(line)] as const] : [];
  });
  return {
    security: sheet.security,
    report: `${sheet.report.form}, balance day ${sheet.report.balanceDay}${sheet.report.old ? " (old)" : ""}, ${sheet.report.url}`,
    shares: Object.fromEntries(Object.entries(full.shares).filter(([k]) => k !== "averageAboveCoverMeans")),
    ...Object.fromEntries(lines),
    ...(sheet.fromAnnual ? { asOldAsTheAnnualReport: `${sheet.fromAnnual.groups.join(", ")}: ${sheet.fromAnnual.balanceDay}` } : {}),
    ...(sheet.trailing?.freeCashFlow ? { freeCashFlowLastTwelveMonths: `${sheet.trailing.freeCashFlow.toString()}${sheet.trailing.unit === "USD" ? "" : ` ${sheet.trailing.unit}`}` } : {}),
    ...(full.splitWarning ? { splitWarning: full.splitWarning } : {}),
    ...(sheet.foreignNotices > 0 ? { foreignNoticesNotShown: sheet.foreignNotices } : {}),
    filedSince: sheet.later.map((f) => `${f.filedOn} ${f.form}: ${f.about.join(", ")}`),
    notFound: sheet.notFound,
  };
}

/** The sheet as Claude reads it: only what was found, and a list of what was not. */
export function capitalSheetView(sheet: CapitalSheet) {
  const { cover, trailing } = sheet;
  return {
    security: sheet.security,
    report: sheet.report,
    shares: {
      ...(cover ? { onCover: cover.total.toString(), coverDay: cover.on, ...(cover.classes.length > 0 ? { byClass: cover.classes.map((c) => ({ class: c.name, shares: c.shares.toString() })) } : {}) } : {}),
      ...(sheet.averageBasic ? { averageInTheNewestQuarter: sheet.averageBasic.toString() } : {}),
      ...(sheet.beyondCover ? { averageAboveCover: sheet.beyondCover.toString(), averageAboveCoverMeans: "Usually warrants already paid for, which count as shares, or shares bought back since the quarter." } : {}),
    },
    atBalanceDay: Object.fromEntries(CAPITAL_GROUPS.filter((g) => sheet.figures.groups[g].length > 0).map((g) => [g, sheet.figures.groups[g].map(lineView)])),
    ...(sheet.fromAnnual ? { fromTheLastAnnualReport: sheet.fromAnnual } : {}),
    ...(sheet.figures.afterBalanceDay.length > 0 ? { reportedAsLaterThanTheBalanceDay: sheet.figures.afterBalanceDay.map((l) => ({ ...lineView(l), on: l.on })) } : {}),
    ...(trailing ? { lastTwelveMonths: { from: trailing.from, to: trailing.to, unit: trailing.unit, ...Object.fromEntries(Object.entries(trailing.items).map(([k, v]) => [k, v.toString()])), ...(trailing.freeCashFlow ? { freeCashFlow: trailing.freeCashFlow.toString() } : {}) } } : {}),
    quotesFromTheReport: sheet.quotes,
    ...(sheet.later.some((f) => f.split) ? { splitWarning: "A later filing speaks of a share split or consolidation: check that the price, the share count and every exercise price are from the same side of it." } : {}),
    ...(sheet.foreignNotices > 0 ? { foreignNoticesNotShown: sheet.foreignNotices } : {}),
    filedSince: sheet.later.map((f) => ({ form: f.form, filedOn: f.filedOn, about: f.about, url: f.url, ...(f.quotes.length > 0 ? { quotes: f.quotes } : {}), ...(f.read ? {} : { notRead: true }) })),
    notFound: sheet.notFound,
  };
}
