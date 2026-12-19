import { eventSourceName, type OrionEvent } from "@/core/db/repositories/events";
import type { TimelineRows } from "@/core/db/repositories/timeline";
import { readPillars } from "@/core/theses/structure";

/**
 * A company's "What changed" timeline (accumulating knowledge): events,
 * announcements and filings, insider trades, score runs, valuation and thesis
 * versions, thesis indicators that changed, claim verdicts, management promises
 * and published research, in one dated list. Each item says what kind of
 * knowledge it is and where it came from. Pure: ./timeline-load.ts gathers the rows.
 */

/** The four labels of PRODUCT_SPEC §3, coarsened from the eight evidence categories. */
export type KnowledgeLabel = "fact" | "guidance" | "estimate" | "speculation";

export const KNOWLEDGE_LABELS: Record<KnowledgeLabel, string> = {
  fact: "Fact",
  guidance: "Guidance",
  estimate: "Estimate",
  speculation: "Speculation",
};

/** Evidence category (PRODUCT_SPEC §3) to the label shown on the timeline. */
export function labelOfCategory(category: string): KnowledgeLabel {
  switch (category) {
    case "verified_fact":
    case "company_reported":
      return "fact";
    case "company_guidance":
      return "guidance";
    case "analyst_consensus":
    case "orion_assumption":
    case "analytical_inference":
      return "estimate";
    default:
      return "speculation";
  }
}

export type TimelineKind = "event" | "insider_trade" | "score" | "valuation" | "thesis" | "indicator" | "claim" | "promise" | "research";

export interface TimelineItem {
  readonly id: string;
  readonly securityId: string;
  readonly kind: TimelineKind;
  /** The date the change is about (an announcement's date, a valuation's as-of date). */
  readonly date: string;
  /** When Orion recorded it: what "since you last looked" compares with. */
  readonly recordedAt: Date;
  readonly title: string;
  readonly detail: string | null;
  readonly label: KnowledgeLabel;
  readonly source: string;
  readonly url: string | null;
  /** A material event, a failed indicator, a missed promise or a claim found out of date or in conflict. */
  readonly important: boolean;
}

const KIND_NAMES: Record<string, string> = {
  announcement: "Announcement",
  filing: "Filing",
  insider_trade: "Insider trade",
  short_position: "Short position",
  macro_release: "Release",
  shared_link: "Shared link",
};

const STATUS_WORDS: Record<string, string> = { pass: "passes", fail: "fails", unknown: "has no answer" };
const OUTCOME_WORDS: Record<string, string> = { delivered: "delivered", partly: "partly delivered", missed: "missed" };
const VERDICT_WORDS: Record<string, string> = { checked: "checked and current", outdated: "out of date", conflicting: "in conflict with another source" };

const short = (text: string, max = 160) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const dateOf = (d: Date) => d.toISOString().slice(0, 10);

function eventItem(e: OrionEvent, securityId: string): TimelineItem {
  const kind = e.kind === "insider_trade" ? "insider_trade" : "event";
  // A shared link is someone's view; a company's own guidance is guidance; everything else filed or announced is a fact as reported.
  const label: KnowledgeLabel = e.kind === "shared_link" ? "speculation" : e.category === "guidance" ? "guidance" : "fact";
  return {
    id: `event:${e.id}`,
    securityId,
    kind,
    date: e.occurredOn,
    recordedAt: e.retrievedAt,
    title: `${KIND_NAMES[e.kind] ?? "Event"}: ${e.title}`,
    detail: null,
    label,
    source: e.manual ? (e.sourceDescription ?? "Entered by hand") : eventSourceName(e.source, e.details),
    url: e.url,
    important: e.materiality === "material",
  };
}

function indicatorLabel(pillars: unknown, key: string): string {
  try {
    for (const p of readPillars(pillars)) for (const i of p.indicators) if (i.key === key) return `${p.title}: ${i.label}`;
  } catch {
    // Unreadable stored pillars: fall back to a plain name.
  }
  return "A thesis indicator";
}

/** Every change for the given securities, newest first (ties by kind and id, so the order is stable). */
export function buildTimeline(events: readonly OrionEvent[], rows: TimelineRows, securityIds: readonly string[]): TimelineItem[] {
  const wanted = new Set(securityIds);
  const items: TimelineItem[] = [];

  for (const e of events) {
    if (e.status !== "active") continue;
    for (const s of e.securities) if (wanted.has(s.id)) items.push(eventItem(e, s.id));
  }

  for (const r of rows.scores) {
    const name = r.kind === "quality" ? "Quality" : "Opportunity";
    const now = r.total ?? "not enough data";
    items.push({
      id: `score:${r.id}`,
      securityId: r.securityId,
      kind: "score",
      date: r.asOf,
      recordedAt: r.createdAt,
      title: `${name} score ${now}${r.previousTotal !== null && r.previousTotal !== r.total ? ` (was ${r.previousTotal})` : ""}`,
      detail: `Confidence grade ${r.grade}.`,
      label: "estimate",
      source: "Orion score run",
      url: null,
      important: false,
    });
  }

  for (const r of rows.valuations) {
    items.push({
      id: `valuation:${r.id}`,
      securityId: r.securityId,
      kind: "valuation",
      date: r.asOf,
      recordedAt: r.createdAt,
      title: `Valuation v${r.versionNumber}: ${r.currency} ${r.baseValuePerShare} a share (base case)${r.previousBase !== null && r.previousBase !== r.baseValuePerShare ? `, was ${r.previousBase}` : ""}`,
      detail: r.changeSummary,
      label: "estimate",
      source: `Valuation version ${r.versionNumber} (${r.method === "dcf" ? "discounted cash flow" : "risked net asset value"})`,
      url: null,
      important: false,
    });
  }

  for (const r of rows.theses) {
    items.push({
      id: `thesis:${r.id}`,
      securityId: r.securityId,
      kind: "thesis",
      date: dateOf(r.createdAt),
      recordedAt: r.createdAt,
      title: `Thesis v${r.versionNumber} recorded${r.conviction !== null ? `, conviction ${r.conviction} of 5` : ""}`,
      detail: short(r.statement),
      label: "estimate",
      source: "Your thesis journal",
      url: null,
      important: false,
    });
  }

  for (const r of rows.thesisChecks) {
    const label = indicatorLabel(r.pillars, r.indicatorKey);
    items.push({
      id: `indicator:${r.id}`,
      securityId: r.securityId,
      kind: "indicator",
      date: dateOf(r.checkedAt),
      recordedAt: r.checkedAt,
      title: `${label} now ${STATUS_WORDS[r.status]}${r.previousStatus ? ` (${STATUS_WORDS[r.previousStatus]} before)` : ""}`,
      detail: r.note,
      // Checked against stored figures, it is a fact; ollie's own manual judgement is an estimate.
      label: r.source === "manual" ? "estimate" : "fact",
      source: r.source === "manual" ? "Your manual check" : `Stored ${r.source}${r.period ? `, ${r.period}` : ""}`,
      url: null,
      important: r.status === "fail",
    });
  }

  for (const r of rows.claimReviews) {
    items.push({
      id: `claim:${r.id}`,
      securityId: r.securityId,
      kind: "claim",
      date: dateOf(r.reviewedAt),
      recordedAt: r.reviewedAt,
      title: `Claim ${VERDICT_WORDS[r.verdict]}: ${short(r.claimText, 120)}`,
      detail: r.note,
      label: labelOfCategory(r.category),
      source: r.sourceTitle ?? "No source (Orion's own view)",
      url: r.sourceUrl,
      important: r.verdict !== "checked",
    });
  }

  for (const r of rows.promises) {
    items.push({
      id: `promise:${r.id}`,
      securityId: r.securityId,
      kind: "promise",
      date: r.madeOn,
      recordedAt: r.createdAt,
      title: `Management ${r.kind === "guidance" ? "guided" : "promised"}: ${short(r.statement, 120)} (by ${r.dueBy})`,
      detail: null,
      label: "guidance",
      source: r.sourceDescription,
      url: r.sourceUrl,
      important: false,
    });
    if (r.outcome && r.resolvedOn) {
      items.push({
        id: `promise-outcome:${r.id}`,
        securityId: r.securityId,
        kind: "promise",
        date: r.resolvedOn,
        recordedAt: r.updatedAt,
        title: `Promise ${OUTCOME_WORDS[r.outcome]}: ${short(r.statement, 120)}`,
        detail: null,
        label: "fact",
        source: r.resolutionSource ?? r.sourceDescription,
        url: null,
        important: r.outcome === "missed",
      });
    }
  }

  for (const r of rows.research) {
    items.push({
      id: `research:${r.id}`,
      securityId: r.securityId,
      kind: "research",
      date: dateOf(r.publishedAt),
      recordedAt: r.publishedAt,
      title: `Research v${r.versionNumber} published`,
      detail: short(r.changeSummary ?? r.summary),
      label: "estimate",
      source: `Research version ${r.versionNumber}`,
      url: null,
      important: false,
    });
  }

  return items.filter((i) => wanted.has(i.securityId)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.recordedAt.getTime() - a.recordedAt.getTime() || a.id.localeCompare(b.id)));
}

/** Items Orion recorded after `seenAt`; every item when the timeline was never marked as read. */
export function newSince(items: readonly TimelineItem[], seenAt: Date | null): TimelineItem[] {
  return seenAt ? items.filter((i) => i.recordedAt.getTime() > seenAt.getTime()) : [...items];
}

export interface SinceSummary {
  readonly total: number;
  readonly byLabel: Readonly<Record<KnowledgeLabel, number>>;
  /** Important items first, then the newest, at most `limit`. */
  readonly highlights: readonly TimelineItem[];
}

/** A short "since you last looked" summary of new items. */
export function sinceSummary(items: readonly TimelineItem[], limit = 3): SinceSummary {
  const byLabel: Record<KnowledgeLabel, number> = { fact: 0, guidance: 0, estimate: 0, speculation: 0 };
  for (const i of items) byLabel[i.label] += 1;
  const highlights = [...items].sort((a, b) => Number(b.important) - Number(a.important)).slice(0, limit);
  return { total: items.length, byLabel, highlights };
}

/** "3 facts, 1 estimate" for the counts that are not zero. */
export function labelCounts(byLabel: Readonly<Record<KnowledgeLabel, number>>): string {
  const plural: Record<KnowledgeLabel, string> = { fact: "facts", guidance: "guidance items", estimate: "estimates", speculation: "speculative items" };
  return (Object.keys(KNOWLEDGE_LABELS) as KnowledgeLabel[])
    .filter((k) => byLabel[k] > 0)
    .map((k) => `${byLabel[k]} ${byLabel[k] === 1 ? (k === "guidance" ? "guidance item" : k === "speculation" ? "speculative item" : k) : plural[k]}`)
    .join(", ");
}
