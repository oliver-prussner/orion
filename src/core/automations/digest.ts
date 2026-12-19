import type { AlertRow } from "@/core/db/repositories/automations";
import type { HealthProblem } from "@/core/jobs/health";
import type { StaleItem } from "@/core/research/staleness";
import type { AlertLevel } from "./levels";

/**
 * Daily digest (D-041, "review today"): the unread alerts of the last
 * DIGEST_DAYS that ask for ollie, act-now first, with a count of the
 * for-the-record ones left to the weekly briefing. Pure; the loader reads the
 * alerts. Never a trade instruction: each item links to its alert.
 */
export const DIGEST_DAYS = 7;

export interface DigestItem {
  id: string;
  level: AlertLevel;
  materiality: AlertRow["materiality"];
  title: string;
  reason: string;
  securityId: string | null;
  /** The security's ticker, filled in by the loader. */
  ticker: string | null;
  /** When the alert was raised (UTC, ISO). */
  raisedAt: string;
  pushed: boolean;
}

export interface DailyDigest {
  /** UTC moment the digest was built (ISO). */
  builtAt: string;
  actNow: DigestItem[];
  reviewToday: DigestItem[];
  /** Unread for-the-record alerts in the same window (shown in the weekly briefing). */
  forTheRecord: number;
  /** Scheduled jobs failing or overdue and data gone stale (src/core/jobs/health.ts). */
  dataHealth: HealthProblem[];
  /** Held and watched companies whose research, valuation or scores predate results, a big announcement or a 10% move. */
  needsReResearch: StaleItem[];
  headline: string;
}

type DigestAlert = Pick<AlertRow, "id" | "level" | "materiality" | "title" | "reason" | "securityId" | "createdAt" | "readAt" | "dismissedAt" | "pushedAt">;

function item(a: DigestAlert): DigestItem {
  return {
    id: a.id,
    level: a.level,
    materiality: a.materiality,
    title: a.title,
    reason: a.reason,
    securityId: a.securityId,
    ticker: null,
    raisedAt: a.createdAt.toISOString(),
    pushed: a.pushedAt !== null,
  };
}

function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function dailyDigest(alerts: readonly DigestAlert[], now: Date, dataHealth: readonly HealthProblem[] = [], needsReResearch: readonly StaleItem[] = []): DailyDigest {
  const since = now.getTime() - DIGEST_DAYS * 24 * 60 * 60 * 1000;
  const open = alerts
    .filter((a) => a.readAt === null && a.dismissedAt === null && a.createdAt.getTime() >= since && a.createdAt.getTime() <= now.getTime())
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const actNow = open.filter((a) => a.level === "act_now").map(item);
  const reviewToday = open.filter((a) => a.level === "review_today").map(item);
  const forTheRecord = open.filter((a) => a.level === "for_record").length;
  const parts: string[] = [];
  if (actNow.length > 0) parts.push(`${count(actNow.length, "alert")} to act on now`);
  if (reviewToday.length > 0) parts.push(`${count(reviewToday.length, "alert")} to review today`);
  if (dataHealth.length > 0) parts.push(`${count(dataHealth.length, "data or job problem")} to check`);
  if (needsReResearch.length > 0) parts.push(`${count(needsReResearch.length, "company", "companies")} to re-research`);
  const headline = parts.length === 0 ? "Nothing needs you today." : `${parts.join(", ")}.`;
  return { builtAt: now.toISOString(), actNow, reviewToday, forTheRecord, dataHealth: [...dataHealth], needsReResearch: [...needsReResearch], headline };
}
