import { FREE_MONTHLY_CREDITS } from "./types";

/**
 * When the announcement sync may run, so the free 500 credits a month last
 * (D-042). One list page costs 1 credit. Plan: every hour while the ASX is open
 * on weekdays (10:00 to 17:00 Sydney, 8 runs) plus the overnight catch-up at
 * 09:00 with the daily jobs, about 9 pages a weekday, roughly 200 a month, leaving the rest for
 * reading documents. The sync also stops while the provider reports fewer
 * credits left than the reserve.
 */
export const SYNC_HOURS_SYDNEY = [9, 10, 11, 12, 13, 14, 15, 16, 17] as const;
/** Credits always kept back for documents ollie opens and for retries. */
export const CREDIT_RESERVE = 100;
/** Most pages one run may read; a busy results day can pass 100 announcements an hour. */
export const MAX_PAGES_PER_RUN = 5;

export interface SyncClock {
  /** Hour 0 to 23 in Sydney. */
  readonly hour: number;
  /** 0 Sunday to 6 Saturday, in Sydney. */
  readonly weekday: number;
}

export type SyncDecision = { run: true; maxPages: number } | { run: false; reason: string; /** True when the month's free credits are the cause, not the clock. */ outOfCredits?: true };

export function sydneyClock(now: Date): SyncClock {
  const parts = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", hour: "numeric", hourCycle: "h23", weekday: "short" }).formatToParts(now);
  const hour = Number(parts.find((p) => p.type === "hour")!.value);
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.find((p) => p.type === "weekday")!.value);
  return { hour, weekday };
}

/** Pure: whether a run at this time may go ahead and how many pages it may read. */
export function syncDecision(clock: SyncClock, monthlyRemaining: number | null): SyncDecision {
  if (clock.weekday === 0 || clock.weekday === 6) return { run: false, reason: "Weekend: the ASX is closed." };
  if (!(SYNC_HOURS_SYDNEY as readonly number[]).includes(clock.hour)) return { run: false, reason: "Outside the planned sync hours." };
  if (monthlyRemaining !== null && monthlyRemaining <= CREDIT_RESERVE) return { run: false, reason: `Only ${monthlyRemaining} of ${FREE_MONTHLY_CREDITS} credits left this month; keeping ${CREDIT_RESERVE} in reserve.`, outOfCredits: true };
  const spare = monthlyRemaining === null ? MAX_PAGES_PER_RUN : monthlyRemaining - CREDIT_RESERVE;
  return { run: true, maxPages: Math.max(1, Math.min(MAX_PAGES_PER_RUN, spare)) };
}
