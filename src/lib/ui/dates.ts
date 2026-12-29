/** Plain dates ("2026-12-29") written the way people say them. Display only. */

const at = (date: string) => new Date(`${date}T00:00:00Z`);
const SHORT = new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", day: "numeric", month: "short" });
const LONG = new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
const SYDNEY = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit" });

/** The day something was saved, in Sydney: 8 am on the 29th there is still the 28th in UTC. */
export function savedDay(instant: Date): string {
  const part = Object.fromEntries(SYDNEY.formatToParts(instant).map((p) => [p.type, p.value]));
  return `${part.year}-${part.month}-${part.day}`;
}

/** "29 Dec", with the year when it is not `today`'s. */
export function shortDate(date: string, today?: string): string {
  const day = SHORT.format(at(date));
  return today && date.slice(0, 4) !== today.slice(0, 4) ? `${day} ${date.slice(0, 4)}` : day;
}

/** "28 Dec 2026": a date in a document always carries its year. */
export const fullDate = (date: string) => `${shortDate(date)} ${date.slice(0, 4)}`;

/** "Tuesday 29 December". */
export function longDate(date: string): string {
  return LONG.format(at(date)).replace(",", "");
}

/** A stored sentence with its dates in words: "Closed on 2026-12-28" -> "Closed on 28 Dec". Leaves anything else alone. */
export function datesInWords(text: string, today: string): string {
  return text.replace(/\b\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b(?![-/\w])/g, (d) => shortDate(d, today));
}
