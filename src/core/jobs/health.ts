import { dateInTimeZone, daysBetween, type PlainDate } from "@/core/finance";
import { closesMissed, STALE_AFTER_CLOSES } from "@/core/marketdata/market-days";

/**
 * Job health and data freshness. A scheduled job can fail every morning
 * without anyone noticing (the RBA exchange-rate sync did), so this works out,
 * from the stored job history and the latest dates in the reference stores,
 * which jobs keep failing, which have stopped succeeding and which data has
 * gone stale. Pure: the loader reads the history.
 */

/** A job failing this many runs in a row (retries exhausted each time) is flagged. */
export const FAILURES_IN_A_ROW = 2;
/** A scheduled job with no success for this many hours is flagged as overdue (it runs daily). */
export const OVERDUE_HOURS = 48;
/** Days of job history read for the check. */
export const HISTORY_DAYS = 14;
/** Dates are counted in Sydney, where the scheduler's day starts. */
export const HEALTH_TIME_ZONE = "Australia/Sydney";

/** What the free database plan holds (Supabase, 500 MB across the account). Above it, the host can refuse requests. */
export const FREE_DATABASE_BYTES = 500_000_000;
/** The share of it that is flagged, early enough to make room. */
export const STORAGE_WARNING_SHARE = 0.8;

/** One stored run of a system job. */
export interface JobRunRecord {
  type: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  attempts: number;
  lastError: string | null;
  finishedAt: Date | null;
  createdAt: Date;
}

/** Last success and failure of each job type, over all its history. */
export interface JobOutcomeTimes {
  type: string;
  lastSuccessAt: Date | null;
  lastFailureAt: Date | null;
}

/** The latest date held in a reference store, e.g. RBA exchange rates. */
export interface SourceFreshness {
  /** Plain-language name, e.g. "Exchange rates (RBA)". */
  name: string;
  latestDate: string | null;
  /**
   * False when nothing needs this store yet (no held, watched or picked
   * security to price), so an empty or old store is not a problem. Default true.
   */
  needed?: boolean;
}

/** A source inside a job that keeps failing while the job itself finishes (D-123). */
export interface FailingSource {
  type: string;
  part: string;
  failures: number;
  firstFailureAt: Date;
  lastFailureAt: Date;
  /** When it last worked, if that is in the history read. */
  lastOkAt?: Date | null;
  reason: string | null;
}

/** A source must fail at least twice, this many hours apart, before it is flagged: one bad hour is normal. */
export const SOURCE_FAILING_HOURS = 20;

/** Sources with a stable step name, in plain words. A series of one source ("abs:cpi") uses the part before the colon. */
const SOURCE_NAMES: Record<string, string> = {
  "sync-macro-releases/abs": "Australian inflation, jobs, growth and wage figures (ABS)",
  "sync-macro-releases/cash-rate": "The cash rate (RBA)",
  "sync-government-contracts/austender": "Australian government contracts (AusTender)",
  "sync-government-contracts/usaspending": "US government contracts (USAspending)",
  "scan-insider-buying/whole-job": "Insider buying across US companies (SEC)",
  "sync-short-positions/whole-job": "Short positions (ASIC)",
  "sync-asx-announcements/whole-job": "ASX announcements (FinancialFilings)",
};

/** What a gap means for ollie, where "older figures stay" would not say it. */
const SINCE_THEN: Record<string, string> = {
  "sync-asx-announcements/whole-job": "Of the company news since then, Orion has only what Claude found on the web, so no news here does not mean nothing happened. When it can read them again, Orion goes back to where it stopped, up to 45 days.",
};

const REASONS: Record<string, string> = {
  unavailable: "it is not answering",
  rate_limited: "its limit on requests was reached",
  unauthorised: "it refuses access",
  invalid_response: "its answers no longer have the expected layout",
  not_found: "its page is gone",
  out_of_credits: "the month's free credits are used up",
  no_companies: "Orion has no list of US company tickers to match it to",
};

export type JobState = "ok" | "failing" | "overdue" | "never-succeeded" | "never-run" | "waiting";

export interface JobHealthRow {
  type: string;
  state: JobState;
  lastSuccessAt: Date | null;
  lastFailureAt: Date | null;
  /** Finished runs that failed since the last success (newest first, retries already used up). */
  failuresInARow: number;
  /** Error of the most recent failed run, cut to 300 characters. */
  lastError: string | null;
}

export interface HealthProblem {
  kind: "job-failing" | "job-overdue" | "job-never-succeeded" | "job-never-run" | "source-failing" | "source-stale" | "source-empty" | "storage-filling";
  /** The job type or the source name. */
  subject: string;
  /** Plain-language description for the dashboard and the digest. */
  text: string;
}

export interface JobHealth {
  jobs: JobHealthRow[];
  problems: HealthProblem[];
  /** How full the database is, in plain words; null when its size was not read. */
  storage: string | null;
}

export interface JobHealthInput {
  /** Job types the scheduler queues (DAILY_JOBS). */
  scheduled: readonly string[];
  /** Recent system job runs, any order. */
  runs: readonly JobRunRecord[];
  /** Last success and failure per type over all history. */
  outcomes: readonly JobOutcomeTimes[];
  sources: readonly SourceFreshness[];
  /** Sources inside jobs that have failed every time since they last worked. */
  failing?: readonly FailingSource[];
  /** Size of the whole database. */
  databaseBytes?: number;
  now: Date;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function shortError(error: string | null): string | null {
  if (!error) return null;
  const line = error.split("\n")[0]!.trim();
  return line.length > 300 ? `${line.slice(0, 297)}...` : line;
}

function jobRow(type: string, runs: readonly JobRunRecord[], outcome: JobOutcomeTimes | undefined, now: Date, anyHistory: boolean): JobHealthRow {
  const newestFirst = [...runs].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  let failuresInARow = 0;
  let lastError: string | null = null;
  for (const run of newestFirst) {
    // Queued or running jobs may still succeed on a retry; cancelled ones say nothing.
    if (run.status !== "succeeded" && run.status !== "failed") continue;
    if (run.status === "succeeded") break;
    failuresInARow += 1;
    lastError ??= shortError(run.lastError);
  }
  if (lastError === null) lastError = shortError(newestFirst.find((r) => r.status === "failed")?.lastError ?? null);
  const lastSuccessAt = outcome?.lastSuccessAt ?? null;
  const lastFailureAt = outcome?.lastFailureAt ?? null;
  const hoursSinceSuccess = lastSuccessAt ? (now.getTime() - lastSuccessAt.getTime()) / 3_600_000 : null;

  let state: JobState = "ok";
  if (failuresInARow >= FAILURES_IN_A_ROW) state = lastSuccessAt ? "failing" : "never-succeeded";
  else if (lastSuccessAt === null && lastFailureAt === null && newestFirst.length === 0) state = anyHistory ? "never-run" : "waiting";
  else if (lastSuccessAt === null) state = lastFailureAt ? "never-succeeded" : "waiting";
  else if (hoursSinceSuccess !== null && hoursSinceSuccess > OVERDUE_HOURS) state = "overdue";
  return { type, state, lastSuccessAt, lastFailureAt, failuresInARow, lastError };
}

function jobProblem(row: JobHealthRow, today: PlainDate): HealthProblem | null {
  const since = (d: Date | null) => (d ? `${plural(Math.max(0, daysBetween(dateInTimeZone(d, HEALTH_TIME_ZONE), today)), "day")} ago` : "never");
  const why = row.lastError ? ` Last error: ${row.lastError}` : "";
  switch (row.state) {
    case "failing":
      return {
        kind: "job-failing",
        subject: row.type,
        text: `Scheduled job ${row.type} has failed ${plural(row.failuresInARow, "run")} in a row (last success ${since(row.lastSuccessAt)}).${why}`,
      };
    case "never-succeeded":
      return { kind: "job-never-succeeded", subject: row.type, text: `Scheduled job ${row.type} has never succeeded.${why}` };
    case "overdue":
      return {
        kind: "job-overdue",
        subject: row.type,
        text: `Scheduled job ${row.type} has not succeeded for ${since(row.lastSuccessAt).replace(" ago", "")}; it should run every day.`,
      };
    case "never-run":
      return { kind: "job-never-run", subject: row.type, text: `Scheduled job ${row.type} has never run, though other scheduled jobs have.` };
    default:
      return null;
  }
}

/** One problem per source: the four ABS series that fail together are one fault. */
function sourceProblems(failing: readonly FailingSource[], today: PlainDate): HealthProblem[] {
  const bySource = new Map<string, FailingSource[]>();
  for (const f of failing) {
    // A spent allowance does not mend within the day, so there is nothing to wait for.
    if (f.failures < FAILURES_IN_A_ROW || (f.reason !== "out_of_credits" && f.lastFailureAt.getTime() - f.firstFailureAt.getTime() < SOURCE_FAILING_HOURS * 3_600_000)) continue;
    const key = `${f.type}/${f.part.split(":")[0]}`;
    bySource.set(key, [...(bySource.get(key) ?? []), f]);
  }
  return [...bySource].map(([key, parts]) => {
    const { type, part, reason } = parts[0]!;
    const name = SOURCE_NAMES[key] ?? (part === "every-company" ? `Every company in scheduled job ${type}` : part === "whole-job" ? `The source of scheduled job ${type}` : `${key.split("/")[1]} in scheduled job ${type}`);
    const from = (p: FailingSource) => p.lastOkAt ?? p.firstFailureAt;
    const first = parts.map(from).reduce((min, d) => (d < min ? d : min));
    const date = dateInTimeZone(first, HEALTH_TIME_ZONE);
    return {
      kind: "source-failing",
      subject: key,
      text: `${name}: no new data since ${date}, ${plural(daysBetween(date, today), "day")} ago${reason ? `, because ${REASONS[reason] ?? reason}` : ""}. ${SINCE_THEN[key] ?? "Orion keeps trying, and older figures stay."}`,
    };
  });
}

/**
 * The health of every scheduled job (and any other system job seen in the
 * history) and of the reference data stores, worst problems first: failing
 * jobs, then jobs that never succeeded, overdue or never-run jobs, then stale
 * or empty data. In a fresh environment where no system job has run yet,
 * nothing is flagged.
 */
export function jobHealth(input: JobHealthInput): JobHealth {
  const today = dateInTimeZone(input.now, HEALTH_TIME_ZONE);
  const runsByType = new Map<string, JobRunRecord[]>();
  for (const run of input.runs) runsByType.set(run.type, [...(runsByType.get(run.type) ?? []), run]);
  const outcomes = new Map(input.outcomes.map((o) => [o.type, o]));
  const anyHistory = input.runs.length > 0 || input.outcomes.some((o) => o.lastSuccessAt || o.lastFailureAt);

  const types = [...new Set([...input.scheduled, ...runsByType.keys()])];
  const scheduled = new Set(input.scheduled);
  const rows = types
    .map((type) => jobRow(type, runsByType.get(type) ?? [], outcomes.get(type), input.now, anyHistory))
    // A job that is no longer scheduled is reported only while it keeps failing.
    .filter((row) => scheduled.has(row.type) || row.state === "failing" || row.state === "never-succeeded")
    .sort((a, b) => a.type.localeCompare(b.type));

  const order: HealthProblem["kind"][] = ["job-failing", "job-never-succeeded", "job-overdue", "job-never-run", "source-failing", "source-stale", "source-empty", "storage-filling"];
  const problems: HealthProblem[] = rows.flatMap((row) => jobProblem(row, today) ?? []);
  problems.push(...sourceProblems(input.failing ?? [], today));
  if (anyHistory) {
    for (const source of input.sources) {
      if (source.needed === false) continue;
      if (source.latestDate === null) {
        problems.push({ kind: "source-empty", subject: source.name, text: `${source.name}: nothing stored yet, though the scheduled jobs are running.` });
        continue;
      }
      const age = daysBetween(source.latestDate as PlainDate, today);
      // Prices and the RBA's rates both skip Sydney's weekends and public holidays.
      if (closesMissed("ASX", source.latestDate as PlainDate, today) >= STALE_AFTER_CLOSES) {
        problems.push({
          kind: "source-stale",
          subject: source.name,
          text: `${source.name}: the latest stored date is ${source.latestDate}, ${plural(age, "day")} old.`,
        });
      }
    }
  }
  const bytes = input.databaseBytes;
  const storage = bytes === undefined ? null : `${Math.round(bytes / 1e6)} of ${FREE_DATABASE_BYTES / 1e6} MB used`;
  if (bytes !== undefined && bytes >= FREE_DATABASE_BYTES * STORAGE_WARNING_SHARE) {
    problems.push({ kind: "storage-filling", subject: "database", text: `Orion's free database is filling up: ${storage}. Ask Claude to make room before it is full, because Orion can stop working then.` });
  }
  problems.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  return { jobs: rows, problems, storage };
}

/** One line for the dashboard's attention list, or null when all is well. */
export function healthSummary(problems: readonly HealthProblem[]): string | null {
  if (problems.length === 0) return null;
  const jobs = problems.filter((p) => p.kind.startsWith("job-")).length;
  const storage = problems.filter((p) => p.kind === "storage-filling").length;
  const sources = problems.length - jobs - storage;
  const parts: string[] = [];
  if (jobs > 0) parts.push(`${plural(jobs, "scheduled job")} failing or overdue`);
  if (sources > 0) parts.push(`${plural(sources, "data source")} out of date`);
  if (parts.length === 0) return problems[0]!.text;
  const first = problems[0]!.text;
  return `${parts.join(" and ")}: ${first.length > 160 ? `${first.slice(0, 157)}...` : first}`;
}
