import { dateParts, type PlainDate } from "@/core/finance";

export type AutomationScheduleKind = "daily" | "weekdays" | "weekly";

/** ISO weekday of a plain date: 1 Monday ... 7 Sunday. */
export function isoWeekday(date: PlainDate): number {
  const { year, month, day } = dateParts(date);
  const js = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return js === 0 ? 7 : js;
}

/** Whether an automation with this schedule runs on `day` (a Sydney date). */
export function isDue(schedule: { schedule: AutomationScheduleKind; weekday: number | null }, day: PlainDate): boolean {
  const weekday = isoWeekday(day);
  switch (schedule.schedule) {
    case "daily":
      return true;
    case "weekdays":
      return weekday <= 5;
    case "weekly":
      return schedule.weekday === weekday;
  }
}

export function describeSchedule(schedule: { schedule: AutomationScheduleKind; weekday: number | null }): string {
  const names = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  switch (schedule.schedule) {
    case "daily":
      return "Every day, 9 am Sydney";
    case "weekdays":
      return "Monday to Friday, 9 am Sydney";
    case "weekly":
      return `Every ${names[(schedule.weekday ?? 1) - 1]}, 9 am Sydney`;
  }
}
