import type { ReportListItem } from "@/core/db/repositories/research";

export interface ResearchEntry {
  versionId: string;
  securityId: string;
  ticker: string;
  name: string;
  versionNumber: number;
  asOf: string;
  summary: string;
  publishedAt: Date | null;
  reviewDueOn: string | null;
}

export interface ResearchOverview {
  /** Published research whose review date has arrived, most overdue first. */
  dueForReview: ResearchEntry[];
  /** Imported drafts waiting to be reviewed and published, newest first. */
  drafts: ResearchEntry[];
  /** Latest published version of each report, most recently published first. */
  recent: ResearchEntry[];
  /** Ids of open holdings with no published research. */
  unresearchedHoldings: string[];
}

/**
 * What the dashboard shows about research. `today` is a plain date in Sydney;
 * a review is due on its review date. Only the latest published version of a
 * report counts, and a draft only when it is newer than that version.
 */
export function researchOverview(reports: readonly ReportListItem[], today: string, heldSecurityIds: readonly string[]): ResearchOverview {
  const dueForReview: ResearchEntry[] = [];
  const drafts: ResearchEntry[] = [];
  const recent: ResearchEntry[] = [];
  const researched = new Set<string>();

  for (const r of reports) {
    const entry = (v: ReportListItem["versions"][number]): ResearchEntry => ({
      versionId: v.id,
      securityId: r.security.id,
      ticker: r.security.ticker,
      name: r.security.name,
      versionNumber: v.versionNumber,
      asOf: v.asOf,
      summary: v.summary,
      publishedAt: v.publishedAt,
      reviewDueOn: v.reviewDueOn,
    });
    const byNumber = [...r.versions].sort((a, b) => b.versionNumber - a.versionNumber);
    const published = byNumber.find((v) => v.status === "published");
    const draft = byNumber.find((v) => v.status === "draft" && (!published || v.versionNumber > published.versionNumber));
    if (draft) drafts.push(entry(draft));
    if (!published) continue;
    researched.add(r.security.id);
    recent.push(entry(published));
    if (published.reviewDueOn && published.reviewDueOn <= today) dueForReview.push(entry(published));
  }

  const time = (d: Date | null) => d?.getTime() ?? 0;
  dueForReview.sort((a, b) => a.reviewDueOn!.localeCompare(b.reviewDueOn!) || a.ticker.localeCompare(b.ticker));
  recent.sort((a, b) => time(b.publishedAt) - time(a.publishedAt) || a.ticker.localeCompare(b.ticker));
  drafts.sort((a, b) => b.asOf.localeCompare(a.asOf) || a.ticker.localeCompare(b.ticker));
  return { dueForReview, drafts, recent, unresearchedHoldings: [...new Set(heldSecurityIds)].filter((id) => !researched.has(id)) };
}
