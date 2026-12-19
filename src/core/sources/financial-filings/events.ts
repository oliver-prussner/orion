import { dateInTimeZone, type PlainDate } from "@/core/finance";
import type { MatchedAnnouncement } from "./select";
import type { AnnouncementImportance } from "./types";

/** Event spine row shape for a provider event (matches the events repository's ProviderEvent). */
export interface AnnouncementEvent {
  readonly externalId: string;
  readonly kind: "announcement" | "insider_trade";
  readonly category: MatchedAnnouncement["kind"]["category"];
  readonly occurredOn: PlainDate;
  readonly publishedAt: Date;
  readonly title: string;
  readonly materiality: "info" | "notable" | "material";
  readonly url: string | null;
  readonly details: Record<string, unknown>;
  readonly securityIds: readonly string[];
}

const MATERIALITY: Record<AnnouncementImportance, AnnouncementEvent["materiality"]> = { high: "material", medium: "notable", low: "info" };
const https = (u: string | null) => (u && u.startsWith("https://") ? u : null);

/**
 * One matched announcement as an event (D-042): occurred on its Sydney release
 * date, published at its release time; director's dealings are insider trades.
 * Several tracked securities of one company share one event.
 */
export function announcementEvents(matched: readonly MatchedAnnouncement[]): AnnouncementEvent[] {
  const byId = new Map<string, { m: MatchedAnnouncement; securityIds: Set<string> }>();
  for (const m of matched) {
    const entry = byId.get(m.announcement.providerId) ?? { m, securityIds: new Set<string>() };
    entry.securityIds.add(m.securityId);
    byId.set(m.announcement.providerId, entry);
  }
  return [...byId.values()].map(({ m, securityIds }) => {
    const a = m.announcement;
    return {
      externalId: a.providerId,
      kind: m.kind.code === "DIRS" ? "insider_trade" : "announcement",
      category: m.kind.category,
      occurredOn: dateInTimeZone(a.releasedAt, "Australia/Sydney"),
      publishedAt: a.releasedAt,
      title: a.title.trim().slice(0, 300) || m.kind.label,
      materiality: MATERIALITY[m.kind.importance],
      url: https(a.viewerUrl) ?? https(a.documentUrl),
      details: {
        typeCode: m.kind.code,
        typeLabel: m.kind.label,
        providerType: a.typeName,
        exchangeHeading: a.sourceFilingType,
        providerCompanyId: a.providerCompanyId,
        importance: m.kind.importance,
        signals: [...m.kind.signals],
        documentUrl: https(a.documentUrl),
        realtime: a.realtime,
      },
      securityIds: [...securityIds],
    };
  });
}
