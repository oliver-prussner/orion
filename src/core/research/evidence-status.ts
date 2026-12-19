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
      ? `${s.sources} ${s.sources === 1 ? "source" : "sources"} not fetched yet`
      : `${s.sourcesUnreachable} of ${s.sourcesChecked} fetched ${s.sourcesChecked === 1 ? "source" : "sources"} unreachable`,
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
