import { dateInTimeZone } from "@/core/finance";
import type { EnqueueJob, JobsRepository } from "@/core/db/repositories/jobs";

/**
 * Recurring jobs. The scheduler enqueues each one with an idempotency key for
 * the day, so calling it twice in a day queues nothing new. Since #243 the
 * scheduler is called every hour (GitHub Actions) as well as once a day
 * (Vercel cron), so a job that must wait for the markets to close says so with
 * `earliestHour`: before that local hour the job is not queued for the day.
 */
export interface DailyJob {
  readonly type: string;
  /** Time zone that decides which day it is, e.g. Australia/Sydney. */
  readonly timeZone: string;
  /** Local hour (0 to 23) before which the day's job is not queued. Default 0. */
  readonly earliestHour?: number;
  /** Queue once an hour instead of once a day (the key includes the local hour). */
  readonly hourly?: boolean;
  /** Queue once ever for this value, not once a day: work a new version of Orion needs doing soon after it goes live. */
  readonly onceFor?: string;
  readonly payload?: (day: string) => unknown;
}

/** The hour of the day (0 to 23) at `now` in `timeZone`. */
export function hourInTimeZone(now: Date, timeZone: string): number {
  const hour = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(now);
  return Number(hour);
}

export function isDue(job: DailyJob, now: Date): boolean {
  return hourInTimeZone(now, job.timeZone) >= (job.earliestHour ?? 0);
}

export function dailyJobRequest(job: DailyJob, now: Date): EnqueueJob {
  const day = dateInTimeZone(now, job.timeZone);
  const key = job.onceFor ? `${job.type}:once:${job.onceFor}` : job.hourly ? `${job.type}:${day}T${String(hourInTimeZone(now, job.timeZone)).padStart(2, "0")}` : `${job.type}:${day}`;
  return { type: job.type, idempotencyKey: key, payload: job.payload?.(day) ?? { day } };
}

export async function enqueueDailyJobs(repo: JobsRepository, schedule: readonly DailyJob[], now: Date) {
  const results = [];
  for (const job of schedule) {
    if (!isDue(job, now)) continue;
    const { job: row, created } = await repo.enqueue(dailyJobRequest(job, now));
    results.push({ type: job.type, jobId: row.id, created });
  }
  return results;
}
