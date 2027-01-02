import { whenFrom, type PlainDate } from "@/core/finance";
import type { CalendarEntry } from "./calendar";

/** The title without its "(expected)" ending, for a place that says so in `dateStanding`. */
export const dateTitle = (e: Pick<CalendarEntry, "title">) => e.title.replace(/ \(expected\)$/, "");

/** How far off a date is and how sure it is: "in 57 days at the latest", "in 9 days, expected but not confirmed". */
export function dateStanding(today: PlainDate, e: Pick<CalendarEntry, "eventDate" | "confirmed" | "atDeadline">): string {
  const when = whenFrom(today, e.eventDate);
  if (e.confirmed) return when;
  return e.atDeadline ? `${when} at the latest, often earlier` : `${when}, expected but not confirmed`;
}
