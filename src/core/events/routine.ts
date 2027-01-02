import type { OrionEvent } from "@/core/db/repositories/events";
import { toDecimal, type Materiality } from "@/core/finance";
import { normaliseCompanyName } from "@/core/research/company-match";
import { mentionIn, spokenName } from "@/core/research/filing-mentions";
import { decodeEntities } from "@/core/sources/html-text";

/**
 * How Orion reads ASX announcements that are paperwork rather than news. The
 * provider files a cleansing notice under "director's dealing" and a quotation
 * form under "share issue", so the type alone makes routine forms look big.
 * Applied when events are read, so rows already stored follow the same rules
 * and the provider's own fields stay as received. Pure.
 */

const ASX_ANNOUNCEMENTS = "financial-filings";
const ASX_NOTICES = "asx-notices";
const US_MENTIONS = "sec-mentions";

/** Forms that follow a share issue, trade or buy-back already announced; they say nothing new about the company. A running buy-back files an "Update" most days. */
const PAPERWORK = /\b(cleansing (notice|statement)|application for quotation of securities|notification (regarding|of) (unquoted|cessation of) securities|(notice under )?section 708a|update - notification of buy-?back)\b/i;
/** The standard director form: what it says is read separately (D-058), and most report no trade on market. */
const DIRECTOR_FORM = /^((initial |final |change (of|in) )director('|’)?s'? interest notices?|appendix 3[xyz])\b|\bappendix 3[xyz]$/i;

/** An insider's US form that an ASX company copied to the ASX under the form's number alone: "FORM 4". */
const BARE_INSIDER_FORM = /^form ([345])(\/a)?$/i;

/** The materiality to use for a stored event: ASX paperwork is routine, and a standard director form is notable at most. */
export function readMateriality(source: string, title: string, stored: Materiality): Materiality {
  if (source !== ASX_ANNOUNCEMENTS) return stored;
  if (PAPERWORK.test(title)) return "info";
  if ((DIRECTOR_FORM.test(title.trim()) || BARE_INSIDER_FORM.test(title.trim())) && stored === "material") return "notable";
  return stored;
}

/** Insider forms with nothing bought or sold on the market: share awards, option exercises, tax withholding and director notices without a trade. */
const NO_TRADE = /(grant, option exercise or tax withholding only|director's interest changed without a trade on market)$/i;

/** A report compared with last year's and found worded much the same, with no new warning. */
const SAME_WORDING = /^10-[KQ] wording changed little or as usual from a year earlier \([^)]*\)$/;

/** The first reading of a small short position, such as 0.04% of an index fund: where Orion started counting, not a change. */
const FIRST_SHORT_POSITION = /^Short position [\d.]+% of shares$/;

/** A US form filed by an ASX company under the form's own name: it repeats what the company told the ASX and says nothing itself. */
const BARE_US_FORM = /^6-K - \S/;

/** A filing that names the company only in a footnote with a web address, or in a row of a table of share prices. */
const NAMED_IN_PASSING = /https?:\/\/|(?:\|[^|]*){4}/;

/** Whether an event is only paperwork: lists fold it away so it does not bury what matters. */
export function isPaperwork(e: Pick<OrionEvent, "source" | "title" | "materiality" | "kind">): boolean {
  if (e.materiality === "material") return false;
  if (e.source === US_MENTIONS) return NAMED_IN_PASSING.test(e.title);
  if (e.kind === "short_position") return e.materiality === "info" && FIRST_SHORT_POSITION.test(e.title);
  return (e.source === ASX_ANNOUNCEMENTS && (PAPERWORK.test(e.title) || BARE_US_FORM.test(e.title))) || (e.kind === "filing" && SAME_WORDING.test(e.title)) || (e.kind === "insider_trade" && NO_TRADE.test(e.title.trim()));
}

const smallWords = (text: string) => text.replace(/[A-Z]+/g, (w) => (/^(CEO|CFO|COO|CTO|CIO|CAO|CRO|CMO|EVP|SVP|VP|US|II|III|IV|[A-Z])$/.test(w) ? w : `${w[0]}${w.slice(1).toLowerCase()}`));

/** SEC gives insiders and their jobs in capitals, surname first: "SMITH ANNA J (GENERAL COUNSEL)" reads "Smith Anna J (General Counsel)". */
function readableOwner(title: string, details: OrionEvent["details"]): string {
  const insider = details.insider;
  const owner = typeof insider === "object" && insider !== null && "owner" in insider ? insider.owner : null;
  if (typeof owner !== "string" || owner === "") return title;
  const [before, after] = [title.slice(0, title.indexOf(owner)), title.slice(title.indexOf(owner) + owner.length)];
  if (!title.includes(owner)) return title;
  return before + (/[a-z]/.test(owner) ? owner : smallWords(owner)) + after.replace(/^ \([^a-z]*?\)(?= )/, smallWords);
}

/** SEC's names for what an 8-K is about, in words. */
const SEC_ITEMS: readonly (readonly [RegExp, string])[] = [
  [/\bRegulation FD disclosure\b/i, "information shared with all investors at once"],
  [/\bresults of operations\b/i, "results"],
  [/\bother events\b/i, "other news"],
  [/\breport of a foreign issuer\b/i, "news from a company based outside the US"],
];

/** "Appendix 3Y Brooke" and "Change of Director's Interest Notice - Carl Stubbings" say whose holding changed; null for any other headline. */
function readableDirectorForm(title: string): string | null {
  if (!DIRECTOR_FORM.test(title)) return null;
  const kind = /appendix 3x|^initial/i.test(title) ? "A new director's shares" : /appendix 3z|^final/i.test(title) ? "A departing director's shares" : /^(change|appendix 3y)|appendix 3y$/i.test(title) ? "Change in a director's shares" : null;
  if (!kind) return null;
  const rest = title.replace(/^((initial |final |change (of|in) )director('|’)?s'? interest notices?|appendix 3[xyz])|appendix 3[xyz]$/i, "").replace(/^[\s:–-]+|[\s:–-]+$/g, "");
  const many = /^x (\d+)\b\s*(?:[–-]\s*)?(.*)$/i.exec(rest);
  if (many) return `${kind.replace("a director's", `${many[1]} directors'`)}${many[2] ? `: ${many[2]}` : ""}`;
  return rest ? `${kind}: ${rest}` : kind;
}

const REPORT_NAMES: Record<string, string> = { "10-K": "annual report", "20-F": "annual report", "40-F": "annual report", "10-Q": "quarterly report" };
const capital = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** A US filing said in words, with the form's number after it: "10-Q: quarterly report" is "Quarterly report (10-Q)". */
function readableFiling(title: string, form: string): string {
  const late = REPORT_NAMES[form.replace(/^NT /, "").replace(/\/A$/, "")];
  if (form.startsWith("NT ") && late) return `Its ${late} will be late (${form})`;
  const what = SEC_ITEMS.reduce((text, [name, words]) => text.replace(name, words), title.slice(form.length + 1).trim().replace(/ \(amended\)$/, ", amended"));
  return `${capital(what)} (${form})`;
}

/** A report's wording check with the warning first: the phrase that is new matters more than how much of the text is the same. */
function readableWording(title: string): string {
  const [, form, changed, shared, note] = /^(10-[KQ]) wording changed (a lot|little or as usual) from a year earlier \(([^)]*)\)(?:; (.+))?$/.exec(title) ?? [];
  if (!form) return title;
  const how = changed === "a lot" ? "reworded far more than usual" : "worded much like a year earlier";
  const phrases = note?.startsWith("new this year: ") ? note.slice("new this year: ".length) : null;
  const report = `${capital(REPORT_NAMES[form] ?? "report")} (${form})`;
  if (phrases) return `${report} now mentions ${phrases}, which the one a year earlier did not${changed === "a lot" ? `. It was also ${how} (${shared})` : ""}`;
  return `${report} ${how} (${shared})${note ? `; ${note}` : ""}`;
}

/** Where the headline starts after its own company's name: "NEXTDC Limited: Class Action" is "Class Action". */
function withoutOwnName(title: string, securities: Repeatable["securities"]): string {
  const colon = title.indexOf(":");
  const prefix = colon > 0 ? normaliseCompanyName(title.slice(0, colon)) : "";
  const own = prefix !== "" && securities.some((s) => normaliseCompanyName(s.name) === prefix || s.ticker.toLowerCase() === prefix);
  const headline = (own && title.slice(colon + 1).trim()) || title;
  // ASX forms end with the code: "Proposed issue of securities - CMM".
  const code = / - ([A-Z0-9]{3,6})$/.exec(headline)?.[1];
  return code && securities.some((s) => s.ticker === code) ? headline.slice(0, -(code.length + 3)).trim() : headline;
}

/** "US$3,915,375" is "US$3.9 million": how much an insider sold matters to the nearest hundred thousand. */
const inMillions = (text: string) => text.replace(/US\$(\d{1,3}(?:,\d{3}){2,})\b/g, (_, n: string) => `US$${toDecimal(n.replaceAll(",", "")).dividedBy(1_000_000).toFixed(1).replace(/\.0$/, "")} million`);

/** What an insider did, from an insider form's title without its number. */
function readableInsider(what: string, form: string): string {
  const said = what
    .replace(/ \(amended\)$/, "")
    .replace(/ \(see remarks?\)/i, "")
    .replace(/^insider trade by a director, officer or 10% holder$/, "A director, officer or 10% holder reported a change in their shares")
    .replace(/grant, option exercise or tax withholding only$/, "had a share award, option exercise or tax withholding, with nothing traded")
    .replace(/ under a 10b5-1 plan$/, " under a plan set in advance");
  return `${inMillions(said)}${form.endsWith("/A") ? " (corrected form)" : ""}`;
}

/** "Short position up to 6.10% of shares (from 4.90%)" is "Shares sold short rose to 6.1% of all its shares, from 4.9%". */
function readableShorts(title: string): string {
  const [, direction, now, before] = /^Short position (?:(up|down) to )?([\d.]+)% of shares(?: \(from ([\d.]+)%\))?$/.exec(title) ?? [];
  if (!now) return title;
  const percent = (text: string) => (toDecimal(text).lessThan("0.1") ? `${text}%` : `${toDecimal(text).toFixed(1)}%`);
  if (!direction || !before) return `${percent(now)} of its shares are sold short`;
  return `Shares sold short ${direction === "up" ? "rose" : "fell"} to ${percent(now)} of all its shares, from ${percent(before)}`;
}

/** The headline as people read it: "4: SMITH ANNA J sold..." is "Smith Anna J sold...", and the company's own name is left off, since every list names the company beside it. */
export function readableTitle(e: Pick<OrionEvent, "title" | "details"> & Partial<Pick<OrionEvent, "securities">>): string {
  if (BARE_US_FORM.test(e.title)) return "Copy of its news filed in the US (form 6-K)";
  const insiderForm = BARE_INSIDER_FORM.exec(e.title.trim());
  if (insiderForm) return `${insiderForm[1] === "3" ? "A new insider's shares" : "Change in an insider's shares"}, filed in the US (form ${insiderForm[1]})`;
  if (e.title.startsWith("Short position ")) return readableShorts(e.title);
  if (e.details.record === "filing_mention") return decodeEntities(e.title);
  if (unread(e.title)) return e.title.replace(/ notice not read:.*$/i, " notice, which Orion could not read");
  const form = typeof e.details.form === "string" ? e.details.form : null;
  const title = readableWording(readableOwner(e.title, e.details));
  // Insider forms are known by their number: 3, 4 and 5.
  if (form && title.startsWith(`${form}:`)) return /^\d(\/A)?$/.test(form) ? readableInsider(title.slice(form.length + 1).trim(), form) : readableFiling(title, form);
  const director = readableDirectorForm(e.title.trim());
  if (director) return director;
  // Several companies in one headline: the name says which.
  return e.securities?.length === 1 ? withoutOwnName(title, e.securities) : title;
}

type Repeatable = Pick<OrionEvent, "source" | "title" | "url" | "occurredOn" | "securities"> & Partial<Pick<OrionEvent, "details" | "category">>;

/** "NEXTDC Limited: Class Action" and "Class Action" are the same headline for that company. */
function headline(e: Repeatable): string {
  return withoutOwnName(e.title.trim(), e.securities).trim().toLowerCase().replace(/\s+/g, " ");
}

/** A stored mention whose words, read by today's rules, are not about the company: "the Cybersecurity Law (“CSL”)". */
function namesSomeoneElse(e: Repeatable): boolean {
  const quote = e.details?.quote;
  if (e.source !== US_MENTIONS || typeof quote !== "string") return false;
  return !e.securities.some((s) => mentionIn(quote, spokenName(s.name) ?? s.name));
}

/** Words two headlines must share before one extra word still makes them the same news. */
const SAME_NEWS_WORDS = 6;
/** An extra word, or any number, that makes it different news. */
const NEW_MEANING = /\p{N}|^(not|no|revised|updated?|corrected|correction|amended|supplementary|second|third|further|final)$/u;
const wordsOf = (text: string) => new Set(text.match(/[\p{L}\p{N}]+/gu) ?? []);

/** The announcement and its copy a few minutes later: "Board rejects control without a premium" and "Board unanimously rejects control without a premium".*/
function sameNews(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  const [short, long] = a.size <= b.size ? [a, b] : [b, a];
  if (short.size < SAME_NEWS_WORDS || long.size - short.size > 1) return false;
  return [...short].every((w) => long.has(w)) && ![...long].some((w) => !short.has(w) && NEW_MEANING.test(w));
}

const unread = (title: string) => /notice not read:/i.test(title);

/**
 * The events without second copies, for lists and counts: an ASX notice Orion
 * has read replaces the bare form it came from (or the form stays when the
 * notice could not be read), and one company's ASX headlines on one day count
 * once when they are identical or one only adds a word. A US filing that turns out to name someone else is left out
 * too, and so is news Claude found (D-164) once the announcement itself has
 * been read: same company, day and kind. Keeps the given order.
 */
export function withoutRepeats<T extends Repeatable>(events: readonly T[]): T[] {
  const read = new Set(events.flatMap((e) => (e.source === ASX_NOTICES && e.url && !unread(e.title) ? [e.url] : [])));
  const forms = new Set(events.flatMap((e) => (e.source === ASX_ANNOUNCEMENTS && e.url ? [e.url] : [])));
  const kindOfNews = (e: T) => e.securities.map((s) => [e.occurredOn, s.id, e.category].join("|"));
  const announced = new Set(events.flatMap((e) => (e.source === ASX_ANNOUNCEMENTS ? kindOfNews(e) : [])));
  const titles = new Set<string>();
  const seen = new Map<string, Set<string>[]>();
  return events.filter((e) => {
    if (e.details?.via === "claude" && kindOfNews(e).some((k) => announced.has(k))) return false;
    if (e.source === ASX_NOTICES) return !(unread(e.title) && e.url && forms.has(e.url));
    if (e.source !== ASX_ANNOUNCEMENTS) return !namesSomeoneElse(e);
    if (e.url && read.has(e.url)) return false;
    const key = [e.occurredOn, ...e.securities.map((s) => s.id).sort()].join("|");
    const title = headline(e);
    if (titles.has(`${key}|${title}`)) return false;
    titles.add(`${key}|${title}`);
    const words = wordsOf(title);
    const before = seen.get(key) ?? [];
    if (before.some((w) => sameNews(w, words))) return false;
    seen.set(key, [...before, words]);
    return true;
  });
}
