import { shortDate } from "@/lib/ui/dates";
import type { PickSummary } from "@/core/research/opportunity-cards";
import type { WaitFor } from "@/core/research/pick-price";
import type { PicksTrackRecordSummary } from "@/core/research/picks";
import type { NewFind } from "@/core/research/unfollowed";
import type { CalendarEntry } from "@/core/catalysts/calendar";
import type { OrionEvent } from "@/core/db/repositories/events";
import type { IdeaStep } from "@/core/db/repositories/ideas";
import type { StoredClose } from "@/core/db/repositories/prices";
import { isPaperwork, readableTitle, withoutRepeats } from "@/core/events/routine";
import { addDays, daysBetween, priceChange, priceText, signedPercent, toDecimal, type Attribution, type Decimal, type PlainDate } from "@/core/finance";
import { IDEA_STAGE_LABELS, type IdeaStage } from "@/core/research/ideas";
import type { PortfolioStressSummary } from "@/core/portfolio/stress";
import { KNOWLEDGE_LABELS, labelCounts } from "@/core/research/timeline";
import type { SinceLastLooked } from "@/core/research/timeline-load";
import { brokenSummary, type CurrentThesis } from "@/core/theses/current";

/**
 * Weekly briefing (issue #200, free part): what changed in the last seven days
 * for the securities ollie holds or watches, built from stored data only. No
 * AI and no provider calls: a scheduled Claude session reads the same briefing
 * through the Orion connector and drafts commentary on top (outputs are drafts).
 * Pure: the loader in ./load.ts gathers the inputs.
 */

export const BRIEFING_DAYS = 7;
/** Moves smaller than this (5%) are left out of "biggest moves" unless held. */
export const NOTABLE_MOVE = "0.05";

export interface BriefingSecurity {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly held: boolean;
  /** An ETF or other fund, which needs no research of its own. */
  readonly fund?: boolean;
  readonly watched: boolean;
}

export interface BriefingInput {
  readonly today: PlainDate;
  readonly securities: readonly BriefingSecurity[];
  /** Closes from at least BRIEFING_DAYS + 7 days back, so a start price exists across weekends. */
  readonly closes: readonly StoredClose[];
  readonly events: readonly OrionEvent[];
  readonly theses: ReadonlyMap<string, CurrentThesis>;
  /** Securities whose published research is due for review, with the due date. */
  readonly reviewsDue: ReadonlyMap<string, PlainDate>;
  readonly ideas: readonly IdeaStep[];
  /** Catalyst calendar for the coming week (issue #115). */
  readonly upcoming: readonly CalendarEntry[];
  /** Portfolio stress test on today's holdings; null without priced holdings. */
  readonly stress?: PortfolioStressSummary | null;
  /** What is new on each followed company's timeline since ollie last marked it as read. */
  readonly sinceLastLooked?: readonly SinceLastLooked[];
  /** Companies with any research in Orion, drafts included; left out means not checked. */
  readonly researched?: ReadonlySet<string>;
  /** One line on the investment policy limits the portfolio is over; left out or null when none. */
  readonly overLimits?: string | null;
}

export interface BriefingMove {
  readonly securityId: string;
  readonly code: string;
  readonly held: boolean;
  readonly from: { readonly date: PlainDate; readonly close: string };
  readonly to: { readonly date: PlainDate; readonly close: string };
  readonly currency: string;
  /** Percentage, two decimals, e.g. "-7.25". */
  readonly changePercent: string;
}

export interface WeeklyBriefing {
  readonly from: PlainDate;
  readonly to: PlainDate;
  readonly moves: readonly BriefingMove[];
  readonly events: readonly { readonly id: string; readonly occurredOn: PlainDate; readonly codes: string; readonly title: string; readonly material: boolean; readonly touchesThesis: boolean; readonly url: string | null }[];
  readonly theses: readonly { readonly securityId: string; readonly code: string; readonly health: "broken" | "watch"; readonly detail: string }[];
  readonly reviewsDue: readonly { readonly securityId: string; readonly code: string; readonly dueOn: PlainDate }[];
  readonly ideas: { readonly open: Readonly<Record<string, number>>; readonly recent: readonly { readonly securityId: string; readonly name: string; readonly code: string; readonly stage: string; readonly reason: string; readonly on: PlainDate }[] };
  /** The coming week's dates: reporting dates, dividends, RBA decisions, index rebalances (issue #115). */
  readonly upcoming: readonly { readonly id: string; readonly date: PlainDate; readonly code: string; readonly title: string; readonly confirmed: boolean; readonly source: string; readonly watch: readonly string[] }[];
  /** The targeted scenario that would hurt the portfolio most and the holdings that move together (portfolio risk, D2). */
  readonly risk: {
    readonly currency: string;
    readonly worst: PortfolioStressSummary["worst"];
    readonly movesTogether: readonly (readonly string[])[];
  } | null;
  /** Followed companies with something new on their "What changed" timeline, those to which most happened first. */
  readonly sinceLastLooked: readonly {
    readonly securityId: string;
    readonly code: string;
    /** Date last marked as read; null when never (then the last seven days count). */
    readonly seenOn: string | null;
    readonly total: number;
    /** How many of them happened to the company; the rest is who named it in a filing and Orion's own work on it. */
    readonly happened: number;
    /** e.g. "2 facts, 1 estimate". */
    readonly counts: string;
    readonly highlights: readonly { readonly date: string; readonly title: string; readonly label: string; readonly source: string; readonly important: boolean }[];
  }[];
  /** Plain sentences for the top of the page and for a scheduled session to start from. */
  readonly headlines: readonly string[];
  /** Companies ollie owns that Orion holds no research on, by code (D-185). */
  readonly ownedUnresearched: readonly string[];
  /** Orion's picks this week (up to five above the opportunity cut-off); empty means no strong ideas. Set by the loader. */
  readonly picks?: { readonly cutoff: number; readonly items: readonly PickSummary[]; /** With no picks: the best-scored companies' prices to wait for. */ readonly waitFor?: { readonly looked: number; readonly waiting: readonly WaitFor[] } };
  /** Best companies Claude found that ollie does not follow; their draft scores cannot make them picks until ollie accepts (D-096). Set by the loader. */
  readonly newFinds?: readonly NewFind[];
  /** Companies Claude passed over whose price has since come down to the one worth another look (D-156, D-161). Set by the loader. */
  readonly lookAgain?: readonly { readonly code: string; readonly name: string; readonly currency: string; readonly close: string; readonly on: PlainDate; readonly below: string }[];
  /** Companies Claude passed over whose awaited date, such as a result, went by this week (D-162). Set by the loader. */
  readonly dateHasCome?: readonly { readonly code: string; readonly name: string; readonly waitedFor: string; readonly by: PlainDate }[];
  /** How past picks did after 3, 6 and 12 months (D-052). Set by the loader. */
  readonly picksTrackRecord?: PicksTrackRecordSummary;
}

function lastOnOrBefore(series: readonly StoredClose[], date: PlainDate): StoredClose | undefined {
  let found: StoredClose | undefined;
  for (const c of series) if (c.date <= date && (!found || c.date > found.date)) found = c;
  return found;
}

export function weeklyBriefing(input: BriefingInput): WeeklyBriefing {
  const from = addDays(input.today, -BRIEFING_DAYS);
  const byId = new Map(input.securities.map((s) => [s.id, s]));

  const moves: BriefingMove[] = [];
  for (const s of input.securities) {
    const series = input.closes.filter((c) => c.securityId === s.id);
    const start = lastOnOrBefore(series, from);
    const end = lastOnOrBefore(series, input.today);
    if (!start || !end || end.date <= start.date || start.currency !== end.currency || start.close.isZero()) continue;
    const change = priceChange(start.close, end.close).fraction;
    if (!s.held && change.abs().lt(NOTABLE_MOVE)) continue;
    moves.push({
      securityId: s.id,
      code: s.code,
      held: s.held,
      from: { date: start.date, close: start.close.toString() },
      to: { date: end.date, close: end.close.toString() },
      currency: end.currency,
      changePercent: change.times(100).toFixed(2),
    });
  }
  moves.sort((a, b) => toDecimal(b.changePercent).abs().comparedTo(toDecimal(a.changePercent).abs()) || a.code.localeCompare(b.code));

  const events = withoutRepeats(input.events)
    .filter((e) => e.occurredOn > from && e.occurredOn <= input.today && e.status === "active" && !isPaperwork(e))
    .map((e) => ({
      id: e.id,
      occurredOn: e.occurredOn,
      codes: e.securities.map((s) => byId.get(s.id)?.code ?? s.ticker).join(", ") || "Market",
      title: readableTitle(e),
      material: e.materiality === "material",
      touchesThesis: e.securities.some((s) => (input.theses.get(s.id)?.state.pillars.length ?? 0) > 0),
      url: e.url,
    }))
    .sort((a, b) => Number(b.material) - Number(a.material) || Number(b.touchesThesis) - Number(a.touchesThesis) || (a.occurredOn < b.occurredOn ? 1 : -1));

  const theses: WeeklyBriefing["theses"][number][] = [];
  for (const [securityId, t] of input.theses) {
    const health = t.state.health;
    if (health !== "broken" && health !== "watch") continue;
    const code = byId.get(securityId)?.code ?? "Security";
    theses.push({ securityId, code, health, detail: health === "broken" ? brokenSummary(t.state).join(" ") : "Some indicators have no data or check yet." });
  }
  theses.sort((a, b) => (a.health === b.health ? a.code.localeCompare(b.code) : a.health === "broken" ? -1 : 1));

  const reviewsDue = [...input.reviewsDue]
    .map(([securityId, dueOn]) => ({ securityId, code: byId.get(securityId)?.code ?? "Security", dueOn }))
    .sort((a, b) => (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : a.code.localeCompare(b.code)));

  const open: Record<string, number> = {};
  for (const i of input.ideas) if (i.stage !== "decided" && i.stage !== "dropped") open[IDEA_STAGE_LABELS[i.stage as IdeaStage]] = (open[IDEA_STAGE_LABELS[i.stage as IdeaStage]] ?? 0) + 1;
  const recent = input.ideas
    .filter((i) => i.occurredOn > from && i.occurredOn <= input.today)
    .map((i) => ({ securityId: i.securityId, name: i.securityName, code: `${i.exchangeCode}:${i.ticker}`, stage: IDEA_STAGE_LABELS[i.stage], reason: i.reason, on: i.occurredOn }));

  const next = addDays(input.today, BRIEFING_DAYS);
  const upcoming = input.upcoming
    .filter((e) => e.eventDate > input.today && e.eventDate <= next)
    .map((e) => ({ id: e.id, date: e.eventDate, code: e.ticker ?? "Market", title: e.title, confirmed: e.confirmed, source: e.sourceDescription, watch: e.watch }));

  const headlines: string[] = [];
  const broken = theses.filter((t) => t.health === "broken");
  if (broken.length > 0) headlines.push(`A reason for owning has failed: ${broken.map((t) => t.code).join(", ")}.`);
  if (input.overLimits) headlines.push(input.overLimits);
  const ownedUnresearched = input.researched ? input.securities.filter((s) => s.held && !s.fund && !input.researched!.has(s.id)).map((s) => s.code).sort() : [];
  if (ownedUnresearched.length > 0) headlines.push(`You own ${ownedUnresearched.join(", ")}, but Orion has no research on ${ownedUnresearched.length === 1 ? "it" : "them"} yet.`);
  const material = events.filter((e) => e.material);
  const touching = material.filter((e) => e.touchesThesis).length;
  if (material.length > 0) headlines.push(`${bigNews(material)}${touching > 0 ? ` ${material.length === 1 ? "You have written reasons for owning it." : `${touching} on a company you have written reasons for.`}` : ""}`);
  const big = moves.filter((m) => toDecimal(m.changePercent).abs().gte(10));
  if (big.length > 0) headlines.push(`Moved 10% or more: ${big.map((m) => `${m.code} ${signedPercent(toDecimal(m.changePercent).dividedBy(100))}`).join(", ")}.`);
  if (reviewsDue.length > 0) headlines.push(`${reviewsDue.length} research ${reviewsDue.length === 1 ? "review is" : "reviews are"} due.`);
  const reporting = upcoming.filter((u) => u.code !== "Market" && /results|report|10-K|10-Q|Appendix/i.test(u.title));
  if (reporting.length > 0) headlines.push(`Reporting next week: ${[...new Set(reporting.map((u) => u.code))].join(", ")}.`);
  const rba = upcoming.find((u) => u.title.startsWith("RBA"));
  if (rba) headlines.push(`RBA cash rate decision on ${shortDate(rba.date, input.today)}.`);
  const sinceLastLooked = (input.sinceLastLooked ?? [])
    .map((s) => ({
      securityId: s.securityId,
      code: byId.get(s.securityId)?.code ?? "Security",
      seenOn: s.seenAt ? s.seenAt.toISOString().slice(0, 10) : null,
      total: s.summary.total,
      happened: s.summary.happened,
      counts: labelCounts(s.summary.byLabel),
      highlights: s.summary.highlights.map((h) => ({ date: h.date, title: h.title, label: KNOWLEDGE_LABELS[h.label], source: h.source, important: h.important })),
    }))
    .sort((a, b) => b.happened - a.happened || b.total - a.total || a.code.localeCompare(b.code));
  const happened = sinceLastLooked.filter((s) => s.happened > 0);
  if (happened.length > 0) headlines.push(newSinceHeadline(happened));
  const stress = input.stress ?? null;
  if (stress?.worst && toDecimal(stress.worst.changePercent).lte(-10)) {
    headlines.push(
      `Worst case tested: "${stress.worst.name}" would take ${toDecimal(stress.worst.changePercent).abs().toDecimalPlaces(1).toString()}% off the portfolio${stress.worst.drivers.length > 0 ? `, mostly ${stress.worst.drivers.map((d) => d.code).join(", ")}` : ""}.`,
    );
  }
  if (stress && stress.movesTogether.length > 0) headlines.push(`Moving together, so counted as one holding against your limit: ${stress.movesTogether.map((g) => g.join(" + ")).join("; ")}.`);
  if (headlines.length === 0) headlines.push("A quiet week: no failed reasons, big news, big moves or reviews due.");

  const risk = stress ? { currency: stress.baseCurrency, worst: stress.worst, movesTogether: stress.movesTogether } : null;
  return { from, to: input.today, moves, events, theses, reviewsDue, ideas: { open, recent }, upcoming, risk, sinceLastLooked, ownedUnresearched, headlines };
}

/** Names the first two stories, so the line says what happened and not only how many; the events arrive most important first. */
function bigNews(items: readonly { readonly codes: string; readonly title: string }[]): string {
  const more = items.length - 2;
  const named = items.slice(0, 2).map((e) => `${e.codes}, ${shorten(e.title.replace(/\.$/, ""), 90)}`);
  return `Big news this week: ${named.join("; ")}${more > 0 ? `; and ${more} more` : ""}.`;
}

/** Cuts a long title at a word. */
function shorten(text: string, most: number): string {
  if (text.length <= most) return text;
  return `${text.slice(0, most).replace(/\s+\S*$/, "")}…`;
}

/** Shorter stretches say little about beating a market. */
const MARKET_LINE_MIN_DAYS = 90;

/**
 * How one account did against the same money in an index fund (D-188), for the
 * first fund that can be compared. Null without one, or under 90 days.
 */
export function marketHeadline(a: Pick<Attribution, "from" | "to" | "gain" | "benchmarks"> | null, currency: string, today: PlainDate, account: string | null = null): string | null {
  const b = a?.benchmarks.find((x) => x.sameMoneyGain !== null);
  if (!a || !b || daysBetween(a.from, a.to) < MARKET_LINE_MIN_DAYS) return null;
  const made = (x: Decimal) => `${x.isNegative() ? "lost" : "made"} ${priceText(x.abs(), currency, 0)}`;
  const ahead = a.gain.minus(b.sameMoneyGain!);
  const when = daysBetween(a.from, a.to) >= 360 ? "Over the past year" : `Since ${shortDate(a.from, today)}`;
  const same = `the same money in the ${b.label} would have ${made(b.sameMoneyGain!)}${b.withDividends ? "" : " before dividends"}`;
  return `${when}${account ? `, ${account}` : " your holdings"} ${made(a.gain)}; ${same}. You are ${priceText(ahead.abs(), currency, 0)} ${ahead.isNegative() ? "behind" : "ahead"}.`;
}

/** Names the five to which most happened; a longer list is no headline. */
function newSinceHeadline(items: readonly { code: string; happened: number }[]): string {
  const more = items.length - 5;
  const named = items.slice(0, 5).map((s) => `${s.code} (${s.happened})`);
  return `New since you last looked: ${named.join(", ")}${more > 0 ? ` and ${more} more ${more === 1 ? "company" : "companies"}` : ""}.`;
}

/** The first five codes, and how many more. */
function firstFive(items: readonly { code: string }[]): string {
  const more = items.length - 5;
  return `${items.slice(0, 5).map((i) => i.code).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

/** Null when none had its date this week. */
export function dateHasComeHeadline(items: readonly { code: string }[]): string | null {
  return items.length === 0 ? null : `What Claude was waiting for should be out: ${firstFive(items)}. Worth another look.`;
}

/** Null when none came down. */
export function lookAgainHeadline(items: readonly { code: string }[]): string | null {
  if (items.length === 0) return null;
  return `Cheap enough for another look: ${firstFive(items)}. Claude passed over ${items.length === 1 ? "it" : "them"} at a higher price.`;
}
