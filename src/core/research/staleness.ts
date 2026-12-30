import type { OrionEvent } from "@/core/db/repositories/events";
import { readableTitle } from "@/core/events/routine";
import { addDays, toDecimal, type Decimal, type PlainDate } from "@/core/finance";

/**
 * Research that needs redoing (stale-research refresh): a company's
 * published research, valuation or scores were done before
 * something that could change them: results or a periodic report, a big
 * announcement (takeover, guidance, capital raise, or anything marked material)
 * or a share price move of 10% or more since. Worked out on read from stored
 * dates, so nothing is written and nothing can go out of step. Pure; the
 * loader (staleness-load.ts) reads the inputs.
 */

export type StaleArtefact = "research" | "valuation" | "quality_score" | "opportunity_score";

export const ARTEFACT_LABELS: Record<StaleArtefact, string> = {
  research: "research",
  valuation: "valuation",
  quality_score: "quality score",
  opportunity_score: "opportunity score",
};

/** A move of this size or more since a piece of work was done makes it stale. */
export const STALE_PRICE_MOVE = toDecimal("0.10");
/** A close at most this many days before the work counts as the price it was done at. */
const PRICE_GAP_DAYS = 10;

/** Paperwork (rated info) and changes in who holds the shares do not change what the company is worth. */
const NOT_A_REASON = (e: StaleEvent) => e.materiality === "info" || (e.category === "ownership" && e.materiality !== "material");

const RESULTS_CATEGORIES = new Set(["results", "periodic_report"]);
const BIG_CATEGORIES = new Set(["takeover", "guidance", "capital"]);

/** On an exchange without a feed Orion sees no news or price, so its valuation needs a look by hand this often (D-166). */
export const NO_FEED_LOOK_DAYS = 30;

export interface StaleEvent {
  readonly occurredOn: PlainDate;
  readonly category: string;
  readonly materiality: "info" | "notable" | "material";
  readonly status?: "active" | "withdrawn";
  readonly title: string;
  readonly url: string | null;
  readonly details?: OrionEvent["details"];
  readonly securities?: OrionEvent["securities"];
}

export interface StaleInput {
  readonly security: { readonly id: string; readonly code: string; readonly name: string; readonly held: boolean; readonly watched: boolean };
  /** When each piece of work was last done (published research, latest valuation version, latest score runs). */
  readonly done: Partial<Record<StaleArtefact, PlainDate>>;
  readonly events: readonly StaleEvent[];
  /** ollie agreed that news and price moves up to this date change nothing (D-068). Results still count. */
  readonly agreedThrough?: PlainDate | null;
  /** Stored closes, any order. */
  readonly closes: readonly { readonly date: PlainDate; readonly close: Decimal }[];
  /** Set to today for a company on an exchange Orion collects nothing for. */
  readonly noFeedAsAt?: PlainDate | null;
}

export interface StaleTrigger {
  readonly kind: "results" | "announcement" | "price_move" | "no_feed";
  readonly on: PlainDate;
  readonly text: string;
  readonly url: string | null;
}

export interface StaleItem {
  readonly securityId: string;
  readonly code: string;
  readonly name: string;
  readonly held: boolean;
  readonly watched: boolean;
  /** The work done before a trigger, oldest first. */
  readonly stale: readonly { readonly what: StaleArtefact; readonly doneOn: PlainDate }[];
  /** What happened since, newest first. */
  readonly triggers: readonly StaleTrigger[];
  /** One line: what is stale and why. */
  readonly reason: string;
}

/** The headline the screens use, when the event says enough to word it. */
const headlineOf = (e: StaleEvent) => readableTitle({ title: e.title, details: e.details ?? {}, securities: e.securities });

function trigger(e: StaleEvent): StaleTrigger | null {
  if (e.status === "withdrawn") return null;
  if (RESULTS_CATEGORIES.has(e.category)) return { kind: "results", on: e.occurredOn, text: headlineOf(e), url: e.url };
  if (NOT_A_REASON(e)) return null;
  if (BIG_CATEGORIES.has(e.category) || e.materiality === "material") return { kind: "announcement", on: e.occurredOn, text: headlineOf(e), url: e.url };
  return null;
}

/**
 * The newest results or big announcement after a piece of work was done, or
 * null. ollie can agree that announcements up to `agreedThrough` change
 * nothing (D-068), never results. A price move does not count: values do not
 * depend on the price, and scores read the newest one.
 */
export function newsSince(doneOn: PlainDate, events: readonly StaleEvent[], agreedThrough: PlainDate | null = null): StaleTrigger | null {
  const readTo = agreedThrough && agreedThrough > doneOn ? agreedThrough : doneOn;
  return events
    .map(trigger)
    .filter((t): t is StaleTrigger => t !== null && t.on > (t.kind === "results" ? doneOn : readTo))
    .reduce<StaleTrigger | null>((newest, t) => (newest === null || t.on > newest.on ? t : newest), null);
}

const pct = (d: Decimal) => `${d.isNegative() ? "" : "+"}${d.times(100).toFixed(1)}%`;

/** The price move from the work's date to the latest close, when both are known. */
function priceMove(closes: readonly { date: PlainDate; close: Decimal }[], since: PlainDate): { move: Decimal; on: PlainDate } | null {
  const sorted = [...closes].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const latest = sorted.at(-1);
  if (!latest || latest.date <= since) return null;
  const earliest = addDays(since, -PRICE_GAP_DAYS);
  const base = [...sorted].reverse().find((c) => c.date <= since);
  if (!base || base.date < earliest || !base.close.greaterThan(0)) return null;
  return { move: latest.close.dividedBy(base.close).minus(1), on: latest.date };
}

/** One company: null when no work is stale. */
export function staleResearch(input: StaleInput): StaleItem | null {
  const events = input.events.map(trigger).filter((t): t is StaleTrigger => t !== null);
  const stale: { what: StaleArtefact; doneOn: PlainDate }[] = [];
  const triggers = new Map<string, StaleTrigger>();
  let priceSince: PlainDate | null = null;
  for (const [what, doneOn] of Object.entries(input.done) as [StaleArtefact, PlainDate | undefined][]) {
    if (!doneOn) continue;
    const readTo = input.agreedThrough && input.agreedThrough > doneOn ? input.agreedThrough : doneOn;
    const after = events.filter((t) => t.on > (t.kind === "results" ? doneOn : readTo));
    const move = priceMove(input.closes, readTo);
    const moved = move !== null && move.move.abs().greaterThanOrEqualTo(STALE_PRICE_MOVE);
    const lookBy = what === "valuation" && input.noFeedAsAt ? addDays(readTo, NO_FEED_LOOK_DAYS) : null;
    const unseen = lookBy !== null && lookBy <= input.noFeedAsAt!;
    if (after.length === 0 && !moved && !unseen) continue;
    if (unseen) triggers.set("no_feed", { kind: "no_feed", on: lookBy, text: `Orion collects no prices or news for this company, and nobody has looked since ${readTo}. Find today's price and any results.`, url: null });
    stale.push({ what, doneOn });
    for (const t of after) triggers.set(`${t.kind}|${t.on}|${t.text}`, t);
    if (moved && (priceSince === null || readTo < priceSince)) priceSince = readTo;
  }
  if (stale.length === 0) return null;
  if (priceSince !== null) {
    const move = priceMove(input.closes, priceSince)!;
    triggers.set("price", { kind: "price_move", on: move.on, text: `Price ${pct(move.move)} since ${priceSince}`, url: null });
  }
  stale.sort((a, b) => (a.doneOn < b.doneOn ? -1 : a.doneOn > b.doneOn ? 1 : a.what.localeCompare(b.what)));
  const list = [...triggers.values()].sort((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : a.kind.localeCompare(b.kind)));
  const counts = (["results", "announcement", "price_move"] as const)
    .map((k) => {
      const n = list.filter((t) => t.kind === k).length;
      if (n === 0) return null;
      if (k === "price_move") return list.find((t) => t.kind === k)!.text.toLowerCase();
      return k === "results" ? (n === 1 ? "new results" : `${n} results or reports`) : n === 1 ? "a big announcement" : `${n} big announcements`;
    })
    .filter((s): s is string => s !== null);
  if (counts.length === 0) counts.push(`the last ${NO_FEED_LOOK_DAYS} days, which Orion has no prices or news for`);
  const reason = `${stale.map((s) => ARTEFACT_LABELS[s.what]).join(", ")} done before ${counts.join(", ")}`;
  return { securityId: input.security.id, code: input.security.code, name: input.security.name, held: input.security.held, watched: input.security.watched, stale, triggers: list, reason };
}

/** The queue: holdings first, then the company with the most recent trigger. */
export function staleResearchQueue(inputs: readonly StaleInput[]): StaleItem[] {
  return inputs
    .map(staleResearch)
    .filter((i): i is StaleItem => i !== null)
    .sort((a, b) => Number(b.held) - Number(a.held) || (a.triggers[0]!.on < b.triggers[0]!.on ? 1 : a.triggers[0]!.on > b.triggers[0]!.on ? -1 : 0) || a.code.localeCompare(b.code));
}
