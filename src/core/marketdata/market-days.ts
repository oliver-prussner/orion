import { addDays, dateFromParts, dateParts, isBefore, type PlainDate } from "@/core/finance";

/**
 * Days the share markets Orion prices are closed, worked out from the
 * exchanges' own holiday rules so no yearly list has to be kept up. Checked
 * against ASX's calendars for 2026 and 2027 and NYSE Group's for 2027 to 2029.
 * One-off closures (a day of mourning, a storm) are not known; on those Orion
 * only asks for prices that do not exist, as it did on every holiday before.
 */

const weekdayOf = (d: PlainDate): number => {
  const { year, month, day } = dateParts(d);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
};
const isWeekend = (d: PlainDate): boolean => weekdayOf(d) === 0 || weekdayOf(d) === 6;

/** Easter Sunday (Gregorian calendar, anonymous algorithm). */
export function easterSunday(year: number): PlainDate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return dateFromParts(year, Math.floor(n / 31), (n % 31) + 1);
}

/** The nth given weekday (0 Sunday to 6 Saturday) of a month. */
function nthWeekday(year: number, month: number, weekday: number, n: number): PlainDate {
  const first = dateFromParts(year, month, 1);
  return addDays(first, ((weekday - weekdayOf(first) + 7) % 7) + 7 * (n - 1));
}

/** ASX: a holiday on a weekend moves to the next free weekday, except Anzac Day, which is not replaced. */
function asxHolidays(year: number): Set<PlainDate> {
  const easter = easterSunday(year);
  const days = new Set<PlainDate>([addDays(easter, -2), addDays(easter, 1), dateFromParts(year, 4, 25), nthWeekday(year, 6, 1, 2)]);
  const fixed = [dateFromParts(year, 1, 1), dateFromParts(year, 1, 26), dateFromParts(year, 12, 25), dateFromParts(year, 12, 26)];
  for (const d of fixed) if (!isWeekend(d)) days.add(d);
  for (const d of fixed.filter(isWeekend)) {
    let moved = d;
    while (isWeekend(moved) || days.has(moved)) moved = addDays(moved, 1);
    days.add(moved);
  }
  return days;
}

/** NYSE and NASDAQ: Saturday holidays move to Friday and Sunday ones to Monday; a Saturday New Year's Day is not replaced. */
function usHolidays(year: number): Set<PlainDate> {
  const days = new Set<PlainDate>([
    nthWeekday(year, 1, 1, 3), // Martin Luther King Jr. Day
    nthWeekday(year, 2, 1, 3), // Washington's Birthday
    addDays(easterSunday(year), -2),
    addDays(nthWeekday(year, 6, 1, 1), -7), // Memorial Day: the last Monday of May
    nthWeekday(year, 9, 1, 1), // Labor Day
    nthWeekday(year, 11, 4, 4), // Thanksgiving
  ]);
  const newYear = dateFromParts(year, 1, 1);
  for (const d of [newYear, dateFromParts(year, 6, 19), dateFromParts(year, 7, 4), dateFromParts(year, 12, 25)]) {
    const weekday = weekdayOf(d);
    if (weekday === 6) {
      if (d !== newYear) days.add(addDays(d, -1));
    } else days.add(weekday === 0 ? addDays(d, 1) : d);
  }
  return days;
}

const HOLIDAYS: Record<string, (year: number) => Set<PlainDate>> = { ASX: asxHolidays, NYSE: usHolidays, NASDAQ: usHolidays };

/** False at weekends and on the exchange's holidays. An exchange Orion has no rules for counts every weekday as open. */
export function isMarketOpen(exchangeCode: string, day: PlainDate): boolean {
  if (isWeekend(day)) return false;
  return !HOLIDAYS[exchangeCode]?.(dateParts(day).year).has(day);
}

/**
 * How many daily closes are missing between the last one stored and `today`:
 * the days the exchange traded after `latest`, up to yesterday. Today's own
 * close is not counted, and a morning before the price job has run counts one.
 */
export function closesMissed(exchangeCode: string, latest: PlainDate, today: PlainDate): number {
  let missed = 0;
  for (let d = addDays(latest, 1); isBefore(d, today); d = addDays(d, 1)) if (isMarketOpen(exchangeCode, d)) missed++;
  return missed;
}

/** Three closes missed in a row means a price has stopped updating; fewer is a run that was late or cut short. */
export const STALE_AFTER_CLOSES = 3;

/** The exchange's last trading day before `day`: the newest close that can exist on that day's morning. */
export function lastTradingDayBefore(day: PlainDate, exchangeCode: string): PlainDate {
  let d = addDays(day, -1);
  while (!isMarketOpen(exchangeCode, d)) d = addDays(d, -1);
  return d;
}
