import { announcementKind } from "./kinds";
import type { Announcement, AnnouncementKind } from "./types";

/** A tracked security as the sync sees it: its id, the provider's company id once resolved, and ISINs. */
export interface TrackedSecurity {
  readonly securityId: string;
  readonly providerCompanyId?: number | null;
  readonly isins: readonly string[];
}

export interface MatchedAnnouncement {
  readonly securityId: string;
  readonly announcement: Announcement;
  readonly kind: AnnouncementKind;
}

/**
 * Keeps only announcements of companies Orion tracks, matched by the provider's
 * company id first (resolved once per security and kept in security_identifiers)
 * and ISIN second. Everything else is dropped
 * before storage: the provider's terms allow internal copies, not bulk copies.
 * Duplicates by provider id are removed, keeping the first.
 */
export function selectTracked(announcements: readonly Announcement[], tracked: readonly TrackedSecurity[]): MatchedAnnouncement[] {
  const byIsin = new Map<string, string>();
  const byCompany = new Map<number, string>();
  for (const t of tracked) {
    for (const isin of t.isins) byIsin.set(isin.toUpperCase(), t.securityId);
    if (t.providerCompanyId) byCompany.set(t.providerCompanyId, t.securityId);
  }
  const seen = new Set<string>();
  const out: MatchedAnnouncement[] = [];
  for (const a of announcements) {
    if (seen.has(a.providerId)) continue;
    const securityId = byCompany.get(a.providerCompanyId) ?? a.isins.map((i) => byIsin.get(i.toUpperCase())).find((id) => id !== undefined);
    if (!securityId) continue;
    seen.add(a.providerId);
    out.push({ securityId, announcement: a, kind: announcementKind(a.typeCode, a.typeName) });
  }
  return out;
}
