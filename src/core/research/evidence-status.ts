import { addMonths, type PlainDate } from "@/core/finance";
import { excerptFound, type SourceCheck } from "@/core/sources/check-url";

/**
 * Evidence status of a research version (review finding I1, PRODUCT_SPEC §18):
 * how many claims ollie has checked, how many cited sources Orion could reach,
 * and how many claims rest on evidence older than the review window.
 */

export interface EvidenceClaim {
  readonly id: string;
  readonly sourceId: string | null;
  readonly excerpt: string | null;
  /** When the evidence dates from: the source's publication date, else when it was retrieved. */
  readonly evidenceDate: PlainDate | null;
}

export interface EvidenceStatus {
  readonly claims: number;
  readonly checked: number;
  readonly outdated: number;
  readonly conflicting: number;
  readonly sources: number;
  readonly sourcesChecked: number;
  readonly sourcesUnreachable: number;
  /** Claims whose evidence is older than the review window. */
  readonly aged: number;
  readonly summary: string;
}

export function evidenceStatus(
  claims: readonly EvidenceClaim[],
  verdicts: ReadonlyMap<string, "checked" | "outdated" | "conflicting">,
  sourceOutcomes: ReadonlyMap<string, string>,
  today: PlainDate,
  windowMonths: number,
): EvidenceStatus {
  const sourceIds = [...new Set(claims.flatMap((c) => (c.sourceId ? [c.sourceId] : [])))];
  const count = (v: string) => claims.filter((c) => verdicts.get(c.id) === v).length;
  const cutoff = addMonths(today, -windowMonths);
  const checkedSources = sourceIds.filter((id) => sourceOutcomes.has(id));
  const unreachable = checkedSources.filter((id) => sourceOutcomes.get(id) !== "reachable").length;
  const aged = claims.filter((c) => c.evidenceDate !== null && c.evidenceDate < cutoff).length;
  const s = {
    claims: claims.length,
    checked: count("checked"),
    outdated: count("outdated"),
    conflicting: count("conflicting"),
    sources: sourceIds.length,
    sourcesChecked: checkedSources.length,
    sourcesUnreachable: unreachable,
    aged,
  };
  const parts = [`${s.checked} of ${s.claims} claims checked`];
  if (s.outdated) parts.push(`${s.outdated} outdated`);
  if (s.conflicting) parts.push(`${s.conflicting} conflicting`);
  parts.push(
    s.sourcesChecked === 0
      ? `${s.sources} ${s.sources === 1 ? "source" : "sources"} not opened yet`
      : `${s.sourcesUnreachable} of ${s.sourcesChecked} opened ${s.sourcesChecked === 1 ? "source" : "sources"} could not be reached`,
  );
  if (s.aged) parts.push(`${s.aged} ${s.aged === 1 ? "claim rests" : "claims rest"} on evidence older than ${windowMonths} months`);
  return { ...s, summary: parts.join(" · ") };
}

/** How many claims citing a source have an excerpt that appears in the fetched page. Web pages only. */
export function matchExcerpts(check: SourceCheck, excerpts: readonly string[]): { found: number; checked: number } {
  if (!check.text) return { found: 0, checked: 0 };
  const withText = excerpts.filter((e) => e.trim().length > 0);
  return { found: withText.filter((e) => excerptFound(check.text!, e)).length, checked: withText.length };
}

export interface ClaimCheckSummary {
  readonly checked: number;
  readonly supported: number;
  readonly contradicted: number;
  readonly notFound: number;
  /** Checks waiting for ollie to accept or dismiss. */
  readonly waiting: number;
  /** Supported / checked as a whole percentage, or null when nothing was checked. */
  readonly supportedPercent: number | null;
  readonly summary: string | null;
}

/**
 * The "supported share" of a version (issue #238): of the claims a checker
 * read against their sources (latest check per claim, dismissed ones left
 * out), how many the source supports. Counts only, rounded down.
 */
export function claimCheckSummary(checks: readonly { verdict: "supported" | "contradicted" | "not_found"; status: "pending" | "accepted" | "dismissed" }[]): ClaimCheckSummary {
  const live = checks.filter((c) => c.status !== "dismissed");
  const count = (v: string) => live.filter((c) => c.verdict === v).length;
  const supported = count("supported");
  const waiting = live.filter((c) => c.status === "pending").length;
  const supportedPercent = live.length === 0 ? null : Math.floor((supported * 100) / live.length);
  const summary =
    live.length === 0
      ? null
      : `Claude checked ${live.length} claim${live.length === 1 ? "" : "s"} against their sources: ${supported} supported (${supportedPercent}%)${count("contradicted") ? `, ${count("contradicted")} contradicted` : ""}${count("not_found") ? `, ${count("not_found")} not found` : ""}${waiting ? ` · ${waiting} waiting for you` : ""}.`;
  return { checked: live.length, supported, contradicted: count("contradicted"), notFound: count("not_found"), waiting, supportedPercent, summary };
}
