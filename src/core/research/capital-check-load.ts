import { ciksByListing } from "@/core/catalysts/look-dates";
import { addDays, type Decimal, type PlainDate } from "@/core/finance";
import { fetchSecDocument, fetchSecFilings, fetchSecInstance, InMemoryRawResponseStore, ProviderError, type SecFiling, type SecInstanceFact } from "@/core/marketdata";
import { htmlText } from "@/core/sources/html-text";
import { averageBasicCount, CAPITAL_GROUPS, capitalFigures, coverCount, dealQuotes, EVENT_ITEMS, laterFilings, reportQuotes, sharesBeyondCover, SPLIT_WORDS, trailingYear, type CapitalFigures, type CapitalGroup, type CapitalLine, type CoverCount, type Quote, type TrailingYear } from "./capital-check";

/** Reads one US company's newest reports and later filings from SEC for `capital-check` (D-171). Nothing is stored: SEC keeps it all. */

type Companies = Parameters<typeof ciksByListing>[0];

/** SEC allows ten requests a second. */
const BETWEEN_MS = 120;
/** Far enough back for last year's annual report. */
const PAST_DAYS = 480;
const MOST_READ = 8;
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
  readonly notFound: readonly string[];
}

export type CapitalResult = CapitalSheet | { readonly security: string; readonly problem: string };

export interface CapitalOptions {
  readonly secUserAgent: string | undefined;
  readonly fetchImpl?: typeof fetch;
  readonly wait?: (ms: number) => Promise<void>;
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
  otherClaims: "outside owners, preferred or royalty claims",
};

export async function loadCapitalSheets(companies: Companies, securities: readonly string[], today: PlainDate, options: CapitalOptions): Promise<CapitalResult[]> {
  const userAgent = options.secUserAgent;
  if (!userAgent) return securities.map((security) => ({ security, problem: "SEC could not be asked: its contact setting is missing." }));
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const sec = { userAgent, fetchImpl: options.fetchImpl, store: new InMemoryRawResponseStore() };
  const paced = async <T>(read: () => Promise<T>): Promise<T> => {
    const value = await read();
    await wait(BETWEEN_MS);
    return value;
  };
  const ciks = ciksByListing(companies);
  const out: CapitalResult[] = [];
  let refused = false;
  for (const security of securities) {
    const cik = ciks.get(security);
    if (!cik) out.push({ security, problem: "SEC's company list has no company with this ticker on this exchange. Only US filers can be read." });
    else if (refused) out.push({ security, problem: "SEC asked Orion to slow down. Try again in a few minutes." });
    else {
      try {
        out.push(await readSheet(security, cik));
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        refused ||= error.kind === "rate_limited" || error.kind === "unauthorised";
        out.push({ security, problem: "SEC's filings of this company could not be read just now." });
      }
    }
  }
  return out;

  async function readSheet(security: string, cik: string): Promise<CapitalResult> {
    const filings = (await paced(() => fetchSecFilings(sec, cik, addDays(today, -PAST_DAYS)))).data;
    const report = filings.find((f) => REPORT.test(f.form) && f.reportDate !== null);
    if (!report) return { security, problem: "No annual or quarterly report in the last 16 months." };
    const balanceDay = report.reportDate!;
    const facts = await paced(() => fetchSecInstance(sec, report.url));
    const annual = ANNUAL.test(report.form) ? report : filings.find((f) => ANNUAL.test(f.form) && f.reportDate !== null);
    // An older annual report only fills blanks, so a sheet stands without it.
    const annualFacts = annual === report ? facts : annual ? await optional(() => fetchSecInstance(sec, annual.url)) : null;

    const newest = capitalFigures(facts, balanceDay);
    const older = annual && annual !== report && annualFacts ? capitalFigures(annualFacts, annual.reportDate!) : null;
    // What a quarterly report may leave out: staff shares, warrants and loan terms in full. A blank for cash or loans stays one.
    const filled = older ? (["warrants", "options", "unvestedShares", "conversionTerms", "loanTerms", "leases"] as const).filter((g) => newest.groups[g].length === 0 && older.groups[g].length > 0) : [];
    const groups = { ...newest.groups, ...Object.fromEntries(filled.map((g) => [g, older!.groups[g]])) };

    const text = options.brief ? null : await optional(() => fetchSecDocument(sec, report.url));
    const later = [];
    let reads = 0;
    for (const { filing, about } of laterFilings(filings, balanceDay, report.accessionNumber)) {
      const wanted = !options.brief || about.includes(EVENT_ITEMS["5.03"]!) || about.includes(EVENT_ITEMS["3.03"]!);
      const lines = wanted && reads < MOST_READ && /\.html?$/i.test(filing.url) ? await linesOf(filing) : null;
      if (lines) reads++;
      later.push({ form: filing.form, filedOn: filing.filingDate, about, url: filing.url, quotes: lines ? dealQuotes(filing.form, lines) : [], read: lines !== null, split: lines?.some((l) => SPLIT_WORDS.test(l)) ?? false });
    }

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
      later,
      notFound: [
        ...(cover ? [] : ["the share count on the cover"]),
        ...CAPITAL_GROUPS.filter((g) => groups[g].length === 0).map((g) => GROUP_WORDS[g]),
        ...(trailing ? [] : ["cash flow over the last twelve months"]),
        ...(text || options.brief ? [] : ["the report's own text, so nothing was quoted from it"]),
      ],
    };
  }

  /** Null when SEC does not have it or fails on it; a refusal still stops everything. */
  async function optional<T extends string | SecInstanceFact[]>(read: () => Promise<T>): Promise<T | null> {
    try {
      return await paced(read);
    } catch (error) {
      if (!(error instanceof ProviderError) || error.kind === "rate_limited" || error.kind === "unauthorised") throw error;
      return null;
    }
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
  const line = (l: CapitalLine) => `${l.what}${l.of ? ` (${l.of})` : ""}: ${l.value.toString()}`;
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
    ...(sheet.trailing?.freeCashFlow ? { freeCashFlowLastTwelveMonths: sheet.trailing.freeCashFlow.toString() } : {}),
    ...(full.splitWarning ? { splitWarning: full.splitWarning } : {}),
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
    ...(trailing ? { lastTwelveMonths: { from: trailing.from, to: trailing.to, unit: "USD", ...Object.fromEntries(Object.entries(trailing.items).map(([k, v]) => [k, v.toString()])), ...(trailing.freeCashFlow ? { freeCashFlow: trailing.freeCashFlow.toString() } : {}) } } : {}),
    quotesFromTheReport: sheet.quotes,
    ...(sheet.later.some((f) => f.split) ? { splitWarning: "A later filing speaks of a share split or consolidation: check that the price, the share count and every exercise price are from the same side of it." } : {}),
    filedSince: sheet.later.map((f) => ({ form: f.form, filedOn: f.filedOn, about: f.about, url: f.url, ...(f.quotes.length > 0 ? { quotes: f.quotes } : {}), ...(f.read ? {} : { notRead: true }) })),
    notFound: sheet.notFound,
  };
}
