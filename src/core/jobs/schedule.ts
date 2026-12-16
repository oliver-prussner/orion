import { dateInTimeZone } from "@/core/finance";
import type { EnqueueJob, JobsRepository } from "@/core/db/repositories/jobs";

/**
 * Recurring jobs. The scheduler (a daily cron call) enqueues each one with an
 * idempotency key for the day, so calling it twice in a day queues nothing new.
 */
export interface DailyJob {
  readonly type: string;
  /** Time zone that decides which day it is, e.g. Australia/Sydney. */
  readonly timeZone: string;
  readonly payload?: (day: string) => unknown;
}

export function dailyJobRequest(job: DailyJob, now: Date): EnqueueJob {
  const day = dateInTimeZone(now, job.timeZone);
  return { type: job.type, idempotencyKey: `${job.type}:${day}`, payload: job.payload?.(day) ?? { day } };
}

export async function enqueueDailyJobs(repo: JobsRepository, schedule: readonly DailyJob[], now: Date) {
  const results = [];
  for (const job of schedule) {
    const { job: row, created } = await repo.enqueue(dailyJobRequest(job, now));
    results.push({ type: job.type, jobId: row.id, created });
  }
  return results;
}
