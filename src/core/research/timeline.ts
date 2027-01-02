import { isPaperwork, readableTitle } from "@/core/events/routine";
import { eventSourceName, type OrionEvent } from "@/core/db/repositories/events";
import type { StoredClose } from "@/core/db/repositories/prices";
import type { TimelineRows } from "@/core/db/repositories/timeline";
import { exactPriceText, priceChange, priceText, toDecimal } from "@/core/finance";
import { noteAndLink } from "./promise-words";
import { readPillars } from "@/core/theses/structure";

/**
 * A company's "What changed" timeline (accumulating knowledge): one-day price
 * moves of 10% or more, events,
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

export type TimelineKind = "price" | "event" | "mention" | "insider_trade" | "score" | "valuation" | "thesis" | "indicator" | "claim" | "promise" | "research";

/** What happened to the company, as against a stranger's filing that names it and Orion's own scores, valuations, theses and reports about it. */
export const HAPPENED: ReadonlySet<TimelineKind> = new Set(["event", "price", "insider_trade", "promise"]);

/** The order of "since you last looked" among items that are equally important. */
const rank = (kind: TimelineKind) => (HAPPENED.has(kind) ? 0 : kind === "mention" ? 1 : 2);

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
  /** Paperwork, such as a share award or a cleansing notice: listed, but apart from what matters and not counted as new. */
  readonly routine: boolean;
}

const KIND_NAMES: Record<string, string> = {
  macro_release: "Release",
  shared_link: "Shared link",
  public_record: "Public record",
};

const STATUS_WORDS: Record<string, string> = { pass: "passes", fail: "fails", unknown: "has no answer" };
const OUTCOME_WORDS: Record<string, string> = { delivered: "delivered", partly: "partly delivered", missed: "missed" };
const VERDICT_WORDS: Record<string, string> = { checked: "checked and current", outdated: "out of date", conflicting: "in conflict with another source" };

const short = (text: string, max = 160) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const dateOf = (d: Date) => d.toISOString().slice(0, 10);

/** Announcements, filings and insider trades go by their headline alone, since the source beside it says what they are. A title that already opens with its kind is not given it twice. */
function eventTitle(e: OrionEvent): string {
  const title = readableTitle(e);
  if (e.kind === "announcement" || e.kind === "filing" || e.kind === "insider_trade" || e.kind === "short_position" || e.source === "sec-mentions") return title;
  const kind = KIND_NAMES[e.kind] ?? "Event";
  return title.toLowerCase().startsWith(kind.toLowerCase()) ? title : `${kind}: ${title}`;
}

function eventItem(e: OrionEvent, securityId: string): TimelineItem {
  const kind = e.kind === "insider_trade" ? "insider_trade" : e.source === "sec-mentions" ? "mention" : "event";
  // A shared link is someone's view; a company's own guidance is guidance; everything else filed or announced is a fact as reported.
  const label: KnowledgeLabel = e.kind === "shared_link" ? "speculation" : e.category === "guidance" ? "guidance" : "fact";
  return {
    id: `event:${e.id}`,
    securityId,
    kind,
    date: e.occurredOn,
    recordedAt: e.retrievedAt,
    title: eventTitle(e),
    detail: null,
    label,
    source: e.manual ? (e.sourceDescription ?? "Entered by hand") : eventSourceName(e.source, e.details),
    url: e.url,
    important: e.materiality === "material",
    routine: isPaperwork(e),
  };
}

function indicatorLabel(pillars: unknown, key: string): string {
  try {
    for (const p of readPillars(pillars)) for (const i of p.indicators) if (i.key === key) return `${p.title}: ${i.label}`;
  } catch {
    // Unreadable stored pillars: fall back to a plain name.
  }
  return "A figure in your reasons";
}

/** A one-day move of at least this fraction goes on the timeline. */
export const BIG_DAILY_MOVE = "0.1";
/** From this size a daily move is flagged as needing attention. */
const VERY_BIG_DAILY_MOVE = "0.15";
/** From this size it may be a split rather than news: a 5-for-4 split, the smallest usual one, shows as a fall of 20%. */
const MAYBE_A_SPLIT = "0.2";

/** Big one-day price moves from stored closes (each security's own currency), as facts. */
function priceItems(closes: readonly StoredClose[], wanted: ReadonlySet<string>): Omit<TimelineItem, "routine">[] {
  const out: Omit<TimelineItem, "routine">[] = [];
  const bySecurity = new Map<string, StoredClose[]>();
  for (const c of closes) {
    if (!wanted.has(c.securityId)) continue;
    const list = bySecurity.get(c.securityId) ?? [];
    list.push(c);
    bySecurity.set(c.securityId, list);
  }
  for (const [securityId, series] of bySecurity) {
    const sorted = [...series].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1]!;
      const cur = sorted[i]!;
      if (prev.currency !== cur.currency || prev.close.isZero() || prev.date === cur.date) continue;
      const move = priceChange(prev.close, cur.close).fraction;
      if (move.abs().lessThan(BIG_DAILY_MOVE)) continue;
      const pct = move.times(100).toFixed(1);
      out.push({
        id: `price:${securityId}:${cur.date}`,
        securityId,
        kind: "price",
        date: cur.date,
        // Closes arrive after the market day; count the move as known at the end of that day.
        recordedAt: new Date(`${cur.date}T23:59:59Z`),
        title: `Price ${move.isNegative() ? "down" : "up"} ${pct.replace("-", "")}% in a day, from ${exactPriceText(prev.close, cur.currency)} to ${exactPriceText(cur.close, cur.currency)}`,
        detail: move.abs().greaterThanOrEqualTo(MAYBE_A_SPLIT) ? "A split, consolidation or capital return also shows as a big move; check the announcements." : null,
        label: "fact",
        source: `Daily closing prices (${cur.provider === "eodhd" ? "EODHD" : cur.provider})`,
        url: null,
        important: move.abs().greaterThanOrEqualTo(toDecimal(VERY_BIG_DAILY_MOVE)),
      });
    }
  }
  return out;
}

/** One score a day of each kind: the last one saved, compared with the score before that day. */
function lastOfDay(scores: TimelineRows["scores"]): TimelineRows["scores"] {
  const days = new Map<string, TimelineRows["scores"][number]>();
  for (const r of [...scores].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const key = `${r.securityId}|${r.kind}|${r.asOf}`;
    const first = days.get(key);
    days.set(key, first ? { ...r, previousTotal: first.previousTotal } : r);
  }
  return [...days.values()];
}

/** Every change for the given securities, newest first (ties by kind and id, so the order is stable). */
export function buildTimeline(events: readonly OrionEvent[], rows: TimelineRows, securityIds: readonly string[], closes: readonly StoredClose[] = []): TimelineItem[] {
  const wanted = new Set(securityIds);
  const items: (Omit<TimelineItem, "routine"> & { readonly routine?: boolean })[] = priceItems(closes, wanted);

  for (const e of events) {
    if (e.status !== "active") continue;
    for (const s of e.securities) if (wanted.has(s.id)) items.push(eventItem(e, s.id));
  }

  for (const r of lastOfDay(rows.scores)) {
    const name = r.kind === "quality" ? "Quality" : "Opportunity";
    const now = r.total ?? "not enough evidence yet";
    items.push({
      id: `score:${r.id}`,
      securityId: r.securityId,
      kind: "score",
      date: r.asOf,
      recordedAt: r.createdAt,
      title: `${name} score${r.total === null ? ":" : ""} ${now}${r.previousTotal !== null && r.previousTotal !== r.total ? ` (was ${r.previousTotal})` : ""}`,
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
      title: valuationTitle(r),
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
      title: `Your reasons, version ${r.versionNumber}${r.conviction !== null ? `, conviction ${r.conviction} of 5` : ""}`,
      detail: short(r.statement),
      label: "estimate",
      source: "Your notes",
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
      const outcome = noteAndLink(r.resolutionNote);
      items.push({
        id: `promise-outcome:${r.id}`,
        securityId: r.securityId,
        kind: "promise",
        date: r.resolvedOn,
        recordedAt: r.updatedAt,
        title: `Promise ${OUTCOME_WORDS[r.outcome]}: ${short(r.statement, 120)}`,
        detail: outcome.note || null,
        label: "fact",
        source: r.resolutionSource ?? r.sourceDescription,
        url: outcome.url,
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
      title: `Research version ${r.versionNumber} accepted`,
      detail: short(r.changeSummary ?? r.summary),
      label: "estimate",
      source: `Research version ${r.versionNumber}`,
      url: null,
      important: false,
    });
  }

  return items
    .filter((i) => wanted.has(i.securityId))
    .map((i) => ({ ...i, routine: i.routine ?? false }))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.recordedAt.getTime() - a.recordedAt.getTime() || a.id.localeCompare(b.id)));
}

/** A promise or its outcome recorded more than this many days after it was published fills in the record; it is not news. */
export const PROMISE_NEWS_DAYS = 45;
const DAY_MS = 86_400_000;

const isHistory = (i: TimelineItem) => i.kind === "promise" && i.recordedAt.getTime() - Date.parse(`${i.date}T00:00:00Z`) > PROMISE_NEWS_DAYS * DAY_MS;

/** Items Orion recorded after `seenAt`, without old promises it only now wrote down; every item when `seenAt` is null. */
export function newSince(items: readonly TimelineItem[], seenAt: Date | null): TimelineItem[] {
  return seenAt ? items.filter((i) => i.recordedAt.getTime() > seenAt.getTime() && !isHistory(i)) : [...items];
}

export interface SinceSummary {
  readonly total: number;
  /** How many of them happened to the company; the rest is who named it in a filing and Orion's own work on it. */
  readonly happened: number;
  readonly byLabel: Readonly<Record<KnowledgeLabel, number>>;
  /** Important items first, then what happened to the company, then who named it in a filing, then Orion's own work; the newest first in each, at most `limit`. */
  readonly highlights: readonly TimelineItem[];
}

/** A short "since you last looked" summary of new items, paperwork left out. */
export function sinceSummary(fresh: readonly TimelineItem[], limit = 3): SinceSummary {
  const items = fresh.filter((i) => !i.routine);
  const byLabel: Record<KnowledgeLabel, number> = { fact: 0, guidance: 0, estimate: 0, speculation: 0 };
  for (const i of items) byLabel[i.label] += 1;
  const highlights = [...items].sort((a, b) => Number(b.important) - Number(a.important) || rank(a.kind) - rank(b.kind)).slice(0, limit);
  return { total: items.length, happened: items.filter((i) => HAPPENED.has(i.kind)).length, byLabel, highlights };
}

/** "3 facts, 1 estimate" for the counts that are not zero. */
export function labelCounts(byLabel: Readonly<Record<KnowledgeLabel, number>>): string {
  const plural: Record<KnowledgeLabel, string> = { fact: "facts", guidance: "guidance items", estimate: "estimates", speculation: "speculative items" };
  return (Object.keys(KNOWLEDGE_LABELS) as KnowledgeLabel[])
    .filter((k) => byLabel[k] > 0)
    .map((k) => `${byLabel[k]} ${byLabel[k] === 1 ? (k === "guidance" ? "guidance item" : k === "speculation" ? "speculative item" : k) : plural[k]}`)
    .join(", ");
}

/** Values a share to the cent: stored values carry every digit of the DCF arithmetic. */
function valuationTitle(r: TimelineRows["valuations"][number]): string {
  const base = toDecimal(r.baseValuePerShare);
  const previous = r.previousBase === null ? null : toDecimal(r.previousBase);
  const was = previous !== null && !previous.equals(base) ? `, was ${priceText(previous, r.currency)}` : "";
  return `Your valuation: ${priceText(base, r.currency)} a share (base case)${was}`;
}
