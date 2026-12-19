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

/** Announcement kinds kept for ASX companies Orion does not follow yet (D-048): director dealings, substantial holders, takeovers. */
export const SIGNAL_CANDIDATE_CODES = ["DIRS", "MRQ", "TAR"] as const;

/**
 * Announcements of untracked companies that may signal an opportunity, for
 * discovery. Only the three signal-relevant kinds are kept; everything else
 * from untracked companies is dropped (the provider's terms allow internal
 * copies, not bulk copies). Duplicates by provider id are removed.
 */
export function selectSignalCandidates(announcements: readonly Announcement[], trackedCompanyIds: ReadonlySet<number>, codes: readonly string[] = SIGNAL_CANDIDATE_CODES): Announcement[] {
  const seen = new Set<string>();
  const out: Announcement[] = [];
  for (const a of announcements) {
    if (seen.has(a.providerId) || trackedCompanyIds.has(a.providerCompanyId) || !codes.includes(a.typeCode)) continue;
    seen.add(a.providerId);
    out.push(a);
  }
  return out;
}

/**
 * The ASX code an older ordinary-share ISIN embeds (AU000000XXXN: code XXX,
 * check digit N); null for newer ISINs, which do not embed it. Only a
 * candidate: confirm it with the provider's ticker lookup before use.
 */
export function asxCodeFromIsin(isin: string): string | null {
  const m = /^AU000000([A-Z0-9]{3})\d$/.exec(isin.toUpperCase());
  return m ? m[1]! : null;
}
