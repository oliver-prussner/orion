import { addDays, compareDates, daysBetween, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { listingKey, LOOK_LASTS_DAYS, type FirstLook } from "./first-looks";
import { notACompany } from "./not-a-company";
import { isSameName } from "./renamed-looks";

/**
 * The research pipeline (D-182): every company goes through the same four
 * stages, each costing more than the last, and stops at the first it fails.
 * Pure rules; the numbers here are the dials, explained in
 * docs/research/efficiency.md.
 */

export const RESEARCH_STAGES = ["discovery", "screen", "assessment", "deep"] as const;
export type ResearchStage = (typeof RESEARCH_STAGES)[number];
/** Parked: good, but waiting on a price or an event. Rejected: not worth more work unless something new happens. */
export const RESEARCH_OUTCOMES = ["advance", "park", "reject"] as const;
export type ResearchOutcome = (typeof RESEARCH_OUTCOMES)[number];
export const RUN_KINDS = ["daily", "deep", "bear_case", "weekly_review"] as const;
export type RunKind = (typeof RUN_KINDS)[number];

/** Where a name came from. Few and fixed, so their results can be compared. */
export const LEAD_SOURCES = {
  results: "Company results or guidance",
  contract: "Contract, grant or government funding",
  deal: "Partnership, takeover or split-off",
  regulator: "Approval, trial or policy change",
  insider: "Directors or large holders buying",
  share_count: "Buy-back or share count change",
  industry: "Growing industry or shortage",
  price_fall: "Sharp fall or unusual trading",
  cheap_list: "List of companies cheap on past figures",
  asx_sweep: "Going through unread ASX companies",
  orion_signal: "Hint Orion found by itself",
  look_again: "Seen before, and its price or date has come",
  ollie: "ollie asked",
} as const;
export type LeadSource = keyof typeof LEAD_SOURCES;

/** Judged 0 (none) to 5 (outstanding). Weights add up to 100. */
export const PRIORITY_WEIGHTS = { upside: 25, early: 20, likelihood: 15, catalyst: 15, quality: 10, downside: 10, evidence: 5 } as const;
export type PriorityInput = keyof typeof PRIORITY_WEIGHTS;
export type PriorityScores = Readonly<Record<PriorityInput, number>>;

/** 0 to 100: the order to read companies in. Not a reason to buy, and not the opportunity score. */
export const priorityOf = (scores: PriorityScores): number =>
  Math.round((Object.keys(PRIORITY_WEIGHTS) as PriorityInput[]).reduce((sum, k) => sum + PRIORITY_WEIGHTS[k] * scores[k], 0) / 5);

/** From here a company may have up to twice the usual effort, and goes straight to deep research. */
export const EXCEPTIONAL_PRIORITY = 75;
/** An act-by date this near puts a company at the front. */
const URGENT_DAYS = 10;

/** Most companies one daily run takes at each stage, and pages it may read for each. */
export const STAGE_LIMITS = {
  discovery: { companies: 40, pagesEach: 0 },
  screen: { companies: 12, pagesEach: 2 },
  assessment: { companies: 3, pagesEach: 10 },
  deep: { companies: 1, pagesEach: 40 },
} as const satisfies Record<ResearchStage, { companies: number; pagesEach: number }>;

/** What a run of each kind should cost at most, in US dollars by Claude's own estimate. Not a bill. */
export const RUN_BUDGET_USD: Readonly<Record<RunKind, number>> = { daily: 10, deep: 30, bear_case: 10, weekly_review: 10 };
export const WEEK_BUDGET_USD = 150;
/** Warn from this multiple of a run's budget. */
const OVER_BUDGET = 1.5;
/** Cost of each company worth a full case before the pipeline: about US$2,378 for 15 (29 December 2026 to 2 January 2027). */
export const OLD_COST_PER_QUALIFIED = 158;
export const COST_PER_QUALIFIED_TARGET = 50;

/** The part of screened companies that should be Australian. The rest are American. */
export const ASX_SHARE = 0.6;
const MARKET_DAYS = 14;
const MARKET_DRIFT = 0.15;
const MARKET_MINIMUM = 20;

export interface ResearchLead {
  readonly exchangeCode: string;
  readonly ticker: string;
  readonly companyName: string;
  readonly stage: ResearchStage;
  readonly outcome: ResearchOutcome;
  readonly recordedOn: PlainDate;
  readonly source: string;
  readonly whatHappened: string;
  readonly eventOn: PlainDate | null;
  readonly evidenceUrl: string | null;
  readonly scores: PriorityScores | null;
  readonly priority: number | null;
  readonly actBy: PlainDate | null;
  readonly reason: string;
  readonly risk: string | null;
  readonly reopenWhen: string | null;
}

export interface ResearchRun {
  readonly id: string;
  readonly kind: RunKind;
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly sessionId: string | null;
  readonly summary: string;
  readonly repeats: number;
  readonly stageTokens: Readonly<Record<string, number>> | null;
  readonly bestSource: string | null;
  readonly wasted: string | null;
  readonly missed: string | null;
  readonly lesson: string | null;
  readonly change: string | null;
  readonly tokens: number | null;
  readonly costUsd: Decimal | null;
}

/** One lead a company, the newest. Expects newest first. */
export function newestLeads(leads: readonly ResearchLead[]): Map<string, ResearchLead> {
  const out = new Map<string, ResearchLead>();
  for (const l of leads) if (!out.has(listingKey(l))) out.set(listingKey(l), l);
  return out;
}

const OUTCOME_OF_LOOK = { full_case: "advance", on_hold: "park", set_aside: "reject" } as const;
/** An assessment ends as its first look did, so the two can never disagree. */
export const outcomeOfLook = (look: Pick<FirstLook, "verdict">): ResearchOutcome => OUTCOME_OF_LOOK[look.verdict];

interface Known {
  readonly security: string;
  readonly companyName: string;
  readonly on: PlainDate;
  readonly stage: ResearchStage;
  readonly outcome: ResearchOutcome;
  readonly reason: string;
}

/** The newest thing on record about each company, from leads and first looks. Expects both by listing, newest only. */
export function knownCompanies(leads: ReadonlyMap<string, ResearchLead>, looks: ReadonlyMap<string, FirstLook>): Map<string, Known> {
  const out = new Map<string, Known>();
  for (const [security, l] of looks) out.set(security, { security, companyName: l.companyName, on: l.lookedOn, stage: "assessment", outcome: outcomeOfLook(l), reason: l.reason });
  for (const [security, l] of leads) if (l.recordedOn >= (out.get(security)?.on ?? "")) out.set(security, { security, companyName: l.companyName, on: l.recordedOn, stage: l.stage, outcome: l.outcome, reason: l.reason });
  return out;
}

/**
 * Why a company must not be taken through this stage again, or null. Something
 * dated after the last record reopens it; so does the passing of half a year.
 * An assessment or deep case is work already done, so it is always kept, and so
 * is the screen of a company on hold: that is how a wait is brought up to date.
 */
export function whyNotAgain(known: ReadonlyMap<string, Known>, lead: Pick<ResearchLead, "exchangeCode" | "ticker" | "companyName" | "stage" | "outcome" | "eventOn">, today: PlainDate): string | null {
  if (lead.stage === "assessment" || lead.stage === "deep") return null;
  const security = listingKey(lead);
  const before = known.get(security) ?? [...known.values()].find((k) => isSameName(k.companyName, lead.companyName));
  if (!before || daysBetween(before.on, today) > LOOK_LASTS_DAYS) return null;
  const who = before.security === security ? "" : ` as ${before.security}`;
  if (before.outcome === "advance") {
    const further = RESEARCH_STAGES.indexOf(lead.stage) > RESEARCH_STAGES.indexOf(before.stage);
    if (further || lead.outcome !== "advance") return null;
    if (before.stage === "discovery" || before.stage === "screen") return `it already waits for the next stage${who} since ${before.on}`;
  }
  if (before.outcome === "park" && lead.stage === "screen") return null;
  if (lead.eventOn && compareDates(lead.eventOn, before.on) > 0) return null;
  const did = before.outcome === "advance" ? `passed ${before.stage}` : before.outcome === "park" ? "was put on hold" : "was rejected";
  return `it ${did}${who} on ${before.on}: ${before.reason}`;
}

/**
 * Companies a first look found worth a full case that were never entered in
 * the pipeline, such as looks from before it existed: they wait for deep
 * research like any other, after those with a priority.
 */
export function fullCasesWithoutLead(newest: ReadonlyMap<string, ResearchLead>, looks: ReadonlyMap<string, FirstLook>, today: PlainDate): ResearchLead[] {
  return [...looks].flatMap(([security, l]): ResearchLead[] => {
    const lead = newest.get(security);
    if (l.verdict !== "full_case" || daysBetween(l.lookedOn, today) > LOOK_LASTS_DAYS) return [];
    if (lead && (lead.outcome === "advance" || lead.recordedOn >= l.lookedOn)) return [];
    return [{ exchangeCode: l.exchangeCode, ticker: l.ticker, companyName: l.companyName, stage: "assessment", outcome: "advance", recordedOn: l.lookedOn, source: "look_again", whatHappened: "An earlier look found it worth a full case.", eventOn: null, evidenceUrl: null, scores: null, priority: null, actBy: null, reason: l.reason, risk: null, reopenWhen: null }];
  });
}

/**
 * Companies ollie owns that nobody ever researched, by name. They go first to
 * deep research: money is already in them. Funds are left out. `researched`
 * holds every company with a research version, a draft included.
 */
export function ownedWithoutResearch(held: readonly { readonly exchangeCode: string; readonly ticker: string; readonly name: string; readonly type: string }[], researched: ReadonlySet<string>, today: PlainDate): ResearchLead[] {
  return [...new Map(held.map((s) => [listingKey(s), s])).values()]
    .filter((s) => s.type === "stock" && notACompany(s.name) === null && !POOL.test(s.name) && !researched.has(listingKey(s)))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((s) => ({ exchangeCode: s.exchangeCode, ticker: s.ticker, companyName: s.name, stage: "assessment", outcome: "advance", recordedOn: today, source: "ollie", whatHappened: "ollie owns it and Orion has no research on it.", eventOn: null, evidenceUrl: null, scores: null, priority: null, actBy: null, reason: "Do the reasons to own it hold? The price bar for a new find does not apply.", risk: null, reopenWhen: null }));
}

const isUrgent = (l: ResearchLead, today: PlainDate) => l.actBy !== null && l.actBy >= today && daysBetween(today, l.actBy) <= URGENT_DAYS;

/** Companies waiting for the stage after `done`: near act-by dates first, then by priority, then the longest waiting. */
export function waitingAfter(done: ResearchStage, newest: Iterable<ResearchLead>, today: PlainDate): ResearchLead[] {
  return [...newest]
    .filter((l) => l.stage === done && l.outcome === "advance")
    .sort((a, b) => Number(isUrgent(b, today)) - Number(isUrgent(a, today)) || (b.priority ?? 0) - (a.priority ?? 0) || a.recordedOn.localeCompare(b.recordedOn));
}

/** Whether a company should skip the queue for deep research. */
export const goesStraightToDeep = (l: ResearchLead, today: PlainDate): boolean => l.stage === "assessment" && l.outcome === "advance" && (isUrgent(l, today) || (l.priority ?? 0) >= EXCEPTIONAL_PRIORITY);

export interface MarketSplit {
  readonly asx: number;
  readonly other: number;
  readonly asxShare: number | null;
  readonly next: "ASX" | "US";
}

/** How the last two weeks' screened companies split, and which market to look in next to hold the target. */
export function marketSplit(leads: readonly ResearchLead[], today: PlainDate, days = MARKET_DAYS): MarketSplit {
  const screened = leads.filter((l) => l.stage === "screen" && l.recordedOn > addDays(today, -days));
  const asx = screened.filter((l) => l.exchangeCode === "ASX").length;
  const share = screened.length === 0 ? null : asx / screened.length;
  return { asx, other: screened.length - asx, asxShare: share, next: share === null || share < ASX_SHARE ? "ASX" : "US" };
}

export interface StageCount {
  readonly stage: ResearchStage;
  readonly companies: number;
  readonly advanced: number;
  readonly parked: number;
  readonly rejected: number;
}

/** Companies handled at each stage. One handled twice at a stage counts once, as it ended last. Expects newest first. */
export function stageCounts(leads: readonly ResearchLead[]): StageCount[] {
  return RESEARCH_STAGES.map((stage) => {
    const here = [...newestLeads(leads.filter((l) => l.stage === stage)).values()];
    const n = (o: ResearchOutcome) => here.filter((l) => l.outcome === o).length;
    return { stage, companies: here.length, advanced: n("advance"), parked: n("park"), rejected: n("reject") };
  });
}

export interface SourceYield {
  readonly source: string;
  readonly found: number;
  readonly screened: number;
  readonly assessed: number;
  readonly qualified: number;
}

/** What each source of names led to: most companies worth a full case first, then most worth assessing. */
export function sourceYields(leads: readonly ResearchLead[]): SourceYield[] {
  return [...new Set(leads.map((l) => l.source))]
    .map((source) => {
      const counts = stageCounts(leads.filter((l) => l.source === source));
      const at = (stage: ResearchStage) => counts.find((c) => c.stage === stage)!;
      return { source, found: new Set(leads.filter((l) => l.source === source).map(listingKey)).size, screened: at("screen").companies, assessed: at("assessment").companies, qualified: at("assessment").advanced };
    })
    .sort((a, b) => b.qualified - a.qualified || b.assessed - a.assessed || b.found - a.found);
}

const ZERO = toDecimal("0");

/** The estimated cost of runs, shared between stages by how much the conversation grew in each. */
export function costByStage(runs: readonly ResearchRun[]): Map<string, Decimal> {
  const out = new Map<string, Decimal>();
  const add = (stage: string, cost: Decimal) => out.set(stage, (out.get(stage) ?? ZERO).plus(cost));
  for (const r of runs) {
    if (!r.costUsd) continue;
    const grown = Object.entries(r.stageTokens ?? {}).filter(([, n]) => n > 0);
    const total = grown.reduce((n, [, t]) => n + t, 0);
    if (total === 0) add(r.kind === "daily" ? "not split" : r.kind, r.costUsd);
    else for (const [stage, n] of grown) add(stage, r.costUsd.times(n).dividedBy(total));
  }
  return out;
}

export const costOf = (runs: readonly ResearchRun[]): Decimal => runs.reduce((sum, r) => sum.plus(r.costUsd ?? ZERO), ZERO);

/** Cost for each company worth a full case; null while none or no cost is known. */
export function costPerQualified(leads: readonly ResearchLead[], runs: readonly ResearchRun[]): Decimal | null {
  const qualified = stageCounts(leads).find((c) => c.stage === "assessment")!.advanced;
  const cost = costOf(runs);
  return qualified === 0 || cost.isZero() ? null : cost.dividedBy(qualified);
}

const EMPTY_RUNS = 3;
const UNCOSTED_RUNS = 3;
const DAY_MS = 86_400_000;
const LABEL: Readonly<Record<RunKind, string>> = { daily: "daily run", deep: "deep research run", bear_case: "case against", weekly_review: "weekly review" };

export const startedSince = (runs: readonly ResearchRun[], now: Date, days: number): ResearchRun[] => runs.filter((r) => now.getTime() - r.startedAt.getTime() < days * DAY_MS);

/** What a run should change or say, in plain words. Expects everything newest first. */
export function pipelineWarnings(leads: readonly ResearchLead[], runs: readonly ResearchRun[], today: PlainDate, now: Date): string[] {
  const out: string[] = [];
  const week = costOf(startedSince(runs, now, 7));
  if (week.greaterThan(WEEK_BUDGET_USD)) out.push(`The last seven days cost about US$${week.toFixed(0)}, over the US$${WEEK_BUDGET_USD} budget. Only look at prices and dates that have come due, and finish urgent companies, until it is back under.`);
  const costed = runs.find((r) => r.costUsd);
  if (costed?.costUsd?.greaterThan(RUN_BUDGET_USD[costed.kind] * OVER_BUDGET)) out.push(`The newest ${LABEL[costed.kind]} with a known cost used about US$${costed.costUsd.toFixed(0)} against a budget of US$${RUN_BUDGET_USD[costed.kind]}. Find what it spent it on before doing the same.`);
  const daily = runs.filter((r) => r.kind === "daily").slice(0, EMPTY_RUNS);
  const since = daily.at(-1)?.startedAt.toISOString().slice(0, 10);
  if (daily.length === EMPTY_RUNS && since && !leads.some((l) => l.stage === "assessment" && l.outcome !== "reject" && l.recordedOn >= since)) out.push(`The last ${EMPTY_RUNS} daily runs found nothing worth holding on to. Change where names come from rather than reading more of the same.`);
  const month = costPerQualified(leads.filter((l) => l.recordedOn > addDays(today, -30)), startedSince(runs, now, 30));
  if (month?.greaterThan(COST_PER_QUALIFIED_TARGET)) out.push(`Each company worth a full case cost about US$${month.toFixed(0)} over the last month, above the US$${COST_PER_QUALIFIED_TARGET} aimed for (it was about US$${OLD_COST_PER_QUALIFIED} before the pipeline).`);
  const split = marketSplit(leads, today);
  if (split.asxShare !== null && split.asx + split.other >= MARKET_MINIMUM && Math.abs(split.asxShare - ASX_SHARE) > MARKET_DRIFT) out.push(`${Math.round(split.asxShare * 100)}% of companies screened in two weeks were Australian, against a target of ${ASX_SHARE * 100}%. Look in the ${split.next === "ASX" ? "Australian" : "US"} market next.`);
  if (runs.slice(1).filter((r) => !r.costUsd).length >= UNCOSTED_RUNS) out.push("Several runs have no cost on record. Fill them in, or spending cannot be watched.");
  return out;
}

/** Pools of money and lines with more than three letters (hybrids, deferred settlement, rights): nothing to screen. */
const POOL = /\bFUND\b|\b(?:INCOME|CREDIT|INVESTMENT|EQUITY|OPPORTUNITIES) TRUST\b|\bSERIES \d{4}-\d/i;
const isCompany = (s: { readonly ticker: string; readonly name: string }) => s.ticker.length === 3 && notACompany(s.name) === null && !POOL.test(s.name);

export const asxCompanies = <T extends { readonly ticker: string; readonly name: string }>(listed: readonly T[]): T[] => listed.filter(isCompany);

/** A few ASX companies nobody has read, a different handful each day, so the whole market is covered in turn. */
export function asxToSweep<T extends { readonly ticker: string; readonly name: string }>(listed: readonly T[], known: ReadonlyMap<string, unknown>, today: PlainDate, count: number): T[] {
  const unread = asxCompanies(listed).filter((s) => !known.has(`ASX:${s.ticker}`)).sort((a, b) => a.ticker.localeCompare(b.ticker));
  if (unread.length <= count) return unread;
  const step = Math.floor(unread.length / count);
  const first = Math.abs(daysBetween("2027-01-01" as PlainDate, today)) % step;
  return Array.from({ length: count }, (_, i) => unread[first + i * step]!);
}
