import { addDays, plainDate, type PlainDate } from "@/core/finance";
import { listingKey, type FirstLook } from "./first-looks";

/**
 * The day by which what a look waits for should be known (D-162), read from its
 * own words: "Its late February 2027 result" is 28 February 2027. Software reads
 * plain dates only; words without one ("a takeover bid") give null.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// Capitals only, so the verb "may" is not a month.
const MONTH = "(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\b\\.?";
const YEAR = "(?:,? (20\\d\\d))?";
/** Quarterly figures come out within about a month of the quarter's end. */
const QUARTER_REPORT_DAYS = 31;
/** A quarter named alone whose report is further off than this was more likely a past one. */
const QUARTER_AHEAD_DAYS = 100;

const pad = (n: number) => String(n).padStart(2, "0");
const monthOf = (name: string) => MONTHS.indexOf(name.slice(0, 3)) + 1;
const monthEnd = (year: number, month: number): PlainDate => plainDate(new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10));

/** The given year, else the first year in which the day is not before the look. */
function inYear(year: string | undefined, from: PlainDate, at: (year: number) => PlainDate): PlainDate {
  if (year) return at(Number(year));
  const first = at(Number(from.slice(0, 4)));
  return first >= from ? first : at(Number(from.slice(0, 4)) + 1);
}

export function lookAgainDate(words: string, lookedOn: PlainDate): PlainDate | null {
  const found: PlainDate[] = [];
  // When something already happened, or a rule began: never what is waited for.
  let rest = words.replace(new RegExp(`\\b(?:ran (?:to|until)|filed(?: on)?|since|dated) (?:\\d{1,2} )?${MONTH}(?: \\d{1,2}(?!\\d))?${YEAR}`, "g"), " ; ");
  // Each kind takes its words out, so "18 January" is not read again as "January".
  const take = (pattern: string, read: (groups: readonly (string | undefined)[]) => PlainDate | null) => {
    rest = rest.replace(new RegExp(pattern, "g"), (_all, ...args: unknown[]) => {
      const date = read(args.slice(0, args.findIndex((a) => typeof a === "number")) as (string | undefined)[]);
      if (date) found.push(date);
      return " ; ";
    });
  };
  const day = (d: string, month: string, year: string | undefined) => {
    const valid = (y: number) => `${y}-${pad(monthOf(month))}-${pad(Number(d))}`;
    if (Number(d) < 1 || Number(d) > Number(monthEnd(2028, monthOf(month)).slice(8))) return null;
    return inYear(year, lookedOn, (y) => (Number(d) > Number(monthEnd(y, monthOf(month)).slice(8)) ? monthEnd(y, monthOf(month)) : plainDate(valid(y))));
  };

  // A span counts from its end, "July to September 2027"; "January and April" is two dates.
  rest = rest.replace(new RegExp(`\\b${MONTH}${YEAR} (?:to|or) (?=${MONTH})`, "g"), "");
  // The last or first day of a half year is when loans fall due and rules begin; news of it comes later, so any other date says more.
  const edges: PlainDate[] = [];
  take(`\\b(\\d{1,2}) ${MONTH}${YEAR}`, ([d, m, y]) => {
    const on = day(d!, m!, y);
    if (!on || !/-(12-31|01-01|06-30|07-01)$/.test(on)) return on;
    edges.push(on);
    return null;
  });
  take(`\\b${MONTH} (\\d{1,2})(?!\\d)${YEAR}`, ([m, d, y]) => day(d!, m!, y));
  // A quarter is named by its last month and reported after it. Any other date in the words says more.
  const quarters: PlainDate[] = [];
  rest = rest.replace(new RegExp(`\\b${MONTH}[ -]quarter${YEAR}`, "g"), (_all, m: string, y: string | undefined) => {
    const reported = inYear(y, lookedOn, (year) => addDays(monthEnd(year, monthOf(m)), QUARTER_REPORT_DAYS));
    if (y || reported <= addDays(lookedOn, QUARTER_AHEAD_DAYS)) quarters.push(reported);
    return " ; ";
  });
  take(`\\b${MONTH}${YEAR}`, ([m, y]) => inYear(y, lookedOn, (year) => monthEnd(year, monthOf(m!))));
  take("\\b(first|second) half of (20\\d\\d)", ([half, y]) => monthEnd(Number(y), half === "first" ? 6 : 12));
  take("\\b(first|second|third|fourth) quarter of (20\\d\\d)", ([q, y]) => monthEnd(Number(y), 3 * (["first", "second", "third", "fourth"].indexOf(q!) + 1)));
  take("\\bearly (?:in )?(20\\d\\d)", ([y]) => monthEnd(Number(y), 3));
  take("\\bmiddle of (20\\d\\d)", ([y]) => monthEnd(Number(y), 7));
  take("\\bend of (20\\d\\d)", ([y]) => monthEnd(Number(y), 12));

  // A date before the look is history ("the deal ran to 1 December").
  const ahead = (dates: readonly PlainDate[]) => dates.filter((d) => d >= lookedOn).sort()[0];
  return ahead(found) ?? ahead(quarters) ?? ahead(edges) ?? null;
}

export interface DatedLook {
  readonly look: FirstLook;
  readonly due: PlainDate;
}

/** Looks passed over whose date has gone by, the latest first. Expects one look a company, its newest. */
export function lookAgainDue(newest: Iterable<FirstLook>, today: PlainDate): DatedLook[] {
  const out: DatedLook[] = [];
  for (const look of newest) {
    if (look.verdict === "full_case" || !look.lookAgainWhen) continue;
    const due = lookAgainDate(look.lookAgainWhen, look.lookedOn);
    if (due && due < today) out.push({ look, due });
  }
  return out.sort((a, b) => (a.due > b.due ? -1 : a.due < b.due ? 1 : listingKey(a.look).localeCompare(listingKey(b.look))));
}
