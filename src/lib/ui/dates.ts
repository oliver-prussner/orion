/** Plain dates ("2026-12-29") written the way people say them. Display only. */

const at = (date: string) => new Date(`${date}T00:00:00Z`);
const SHORT = new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", day: "numeric", month: "short" });
const LONG = new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });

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
