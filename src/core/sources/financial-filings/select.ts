import { announcementKind } from "./kinds";
import type { Announcement, AnnouncementKind } from "./types";

/** A tracked security as the sync sees it: its id and ISINs. */
export interface TrackedSecurity {
  readonly securityId: string;
  readonly isins: readonly string[];
}

export interface MatchedAnnouncement {
  readonly securityId: string;
  readonly announcement: Announcement;
  readonly kind: AnnouncementKind;
}

/**
 * Keeps only announcements of companies Orion tracks, matched by ISIN (the
 * provider's company id is recorded once known). Everything else is dropped
 * before storage: the provider's terms allow internal copies, not bulk copies.
 * Duplicates by provider id are removed, keeping the first.
 */
export function selectTracked(announcements: readonly Announcement[], tracked: readonly TrackedSecurity[]): MatchedAnnouncement[] {
  const byIsin = new Map<string, string>();
  for (const t of tracked) for (const isin of t.isins) byIsin.set(isin.toUpperCase(), t.securityId);
  const seen = new Set<string>();
  const out: MatchedAnnouncement[] = [];
  for (const a of announcements) {
    if (seen.has(a.providerId)) continue;
    const securityId = a.isins.map((i) => byIsin.get(i.toUpperCase())).find((id) => id !== undefined);
    if (!securityId) continue;
    seen.add(a.providerId);
    out.push({ securityId, announcement: a, kind: announcementKind(a.typeCode, a.typeName) });
  }
  return out;
}
