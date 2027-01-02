import { z } from "zod";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { firstLooksRepository } from "@/core/db/repositories/first-looks";
import { researchRepository } from "@/core/db/repositories/research";
import { researchPipelineRepository } from "@/core/db/repositories/research-pipeline";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { addDays, daysBetween, plainDate, toDecimal, type PlainDate } from "@/core/finance";
import { type ListingExchange } from "@/core/marketdata/exchanges";
import { cameDown, gapToPrice, listingKey, newestLooks, type FirstLook } from "@/core/research/first-looks";
import { portfolioSnapshot } from "@/core/portfolio";
import { laterCloses } from "@/core/research/first-looks-load";
import { lookAgainDue } from "@/core/research/look-again-date";
import {
  ASX_SHARE,
  asxCompanies,
  asxToSweep,
  COST_PER_QUALIFIED_TARGET,
  costByStage,
  costOf,
  costPerQualified,
  EXCEPTIONAL_PRIORITY,
  fullCasesWithoutLead,
  goesStraightToDeep,
  knownCompanies,
  LEAD_SOURCES,
  marketSplit,
  newestLeads,
  OLD_COST_PER_QUALIFIED,
  outcomeOfLook,
  ownedWithoutResearch,
  pipelineWarnings,
  PRIORITY_WEIGHTS,
  priorityOf,
  RESEARCH_OUTCOMES,
  RESEARCH_STAGES,
  RUN_BUDGET_USD,
  RUN_KINDS,
  sourceYields,
  STAGE_LIMITS,
  stageCounts,
  startedSince,
  waitingAfter,
  WEEK_BUDGET_USD,
  whyNotAgain,
  type LeadSource,
  type ResearchLead,
  type ResearchRun,
} from "@/core/research/pipeline";
import { Listing, listingNames, today } from "./listings";
import { defineTool, ToolInputError, type ToolContext } from "./types";

/** An assessment or deep case must have its rough values saved as a first look no longer ago than this. */
const LOOK_FRESH_DAYS = 7;
const SWEEP = 15;
const DUE_SHOWN = 15;
const LESSONS = 8;

const usd = (v: { toFixed(n: number): string } | null) => (v === null ? null : `US$${v.toFixed(2)}`);

async function load(ctx: ToolContext) {
  const repo = researchPipelineRepository(ctx.db, ctx.userId);
  const [leads, runs, looks] = await Promise.all([repo.leads(), repo.runs(), firstLooksRepository(ctx.db, ctx.userId).all()]);
  return { repo, leads, runs, newest: newestLeads(leads), looks: newestLooks(looks) };
}

const leadView = (l: ResearchLead, look?: FirstLook) => ({
  security: listingKey(l),
  name: l.companyName,
  stage: l.stage,
  outcome: l.outcome,
  on: l.recordedOn,
  source: l.source,
  whatHappened: l.whatHappened,
  eventOn: l.eventOn,
  evidenceUrl: l.evidenceUrl,
  priority: l.priority,
  actBy: l.actBy,
  reason: l.reason,
  ...(l.risk ? { risk: l.risk } : {}),
  ...(l.reopenWhen ? { reopenWhen: l.reopenWhen } : {}),
  ...(look?.values ? { price: look.price.toString(), priceOn: look.priceDate, currency: look.currency, bear: look.values.bear.toString(), base: look.values.base.toString(), bull: look.values.bull.toString(), baseAbovePrice: `${gapToPrice(look)!.times(100).toFixed(0)}%` } : {}),
});

const runView = (r: ResearchRun) => ({ kind: r.kind, startedAt: r.startedAt, summary: r.summary, repeats: r.repeats, bestSource: r.bestSource, wasted: r.wasted, missed: r.missed, lesson: r.lesson, change: r.change, tokens: r.tokens, cost: usd(r.costUsd) });

/** Companies with a case for them and none against, oldest first. Names only: the writer must not see what was found. */
async function withoutBearCase(ctx: ToolContext, wanted: ReadonlySet<string>) {
  const reports = (await researchRepository(ctx.db, ctx.userId).listReports()).filter((r) => r.versions.length > 0 && wanted.has(`${r.security.exchange}:${r.security.ticker}`));
  const ids = reports.map((r) => r.security.id);
  const bears = bearCasesRepository(ctx.db, ctx.userId);
  const [published, drafts] = await Promise.all([bears.latestPublishedOf(ids), bears.latestDraftsOf(ids)]);
  return reports.filter((r) => !published.has(r.security.id) && !drafts.has(r.security.id)).map((r) => ({ security: `${r.security.exchange}:${r.security.ticker}`, name: r.security.name }));
}

/** Companies held now, in any account, that have no research version at all. */
async function ownedAndUnread(ctx: ToolContext, day: PlainDate) {
  const [snapshot, reports, exchanges] = await Promise.all([portfolioSnapshot(ctx.db, ctx.userId, day), researchRepository(ctx.db, ctx.userId).listReports(), securityMasterRepository(ctx.db).listActive()]);
  const exchangeOf = new Map(exchanges.map((s) => [s.id, s.exchangeCode]));
  const held = snapshot.accounts.flatMap((a) => a.valuation?.holdings ?? []).flatMap((h) => {
    const s = snapshot.securities.get(h.securityId);
    const exchangeCode = exchangeOf.get(h.securityId);
    return s && exchangeCode ? [{ exchangeCode, ticker: s.ticker, name: s.name, type: s.type }] : [];
  });
  return ownedWithoutResearch(held, new Set(reports.filter((r) => r.versions.length > 0).map((r) => `${r.security.exchange}:${r.security.ticker}`)), day);
}

export const getResearchPipeline = defineTool({
  name: "get_research_pipeline",
  title: "Where the research pipeline stands",
  description:
    "Start every research session here; the method is in docs/research/method.md. Each company goes through four stages (discovery, screen, assessment, deep) and stops at the first it fails. view daily gives this run's limits and budget, which market to look in next, warnings to act on, what waits at each stage in reading order, companies on hold whose price or date has come, a few unread ASX companies to go through, sessions whose cost still has to be filled in, and recent lessons. view deep gives the companies waiting for deep research (first those marked owned, which ollie holds and nobody researched: the question there is whether the reasons to own it hold, so the 43% bar does not stop it; earlier looks worth a full case are included, without a priority) and the ranked shortlist. view bear_case gives only names that still need a case against them: a session writing one must use no other view. view review gives counts, cost, sources and market split over `days`. Give securities to ask only whether those companies are known already, and how they ended.",
  input: z.object({ view: z.enum(["daily", "deep", "bear_case", "review"]), securities: z.array(Listing).min(1).max(60).optional(), days: z.number().int().min(1).max(365).default(7) }),
  readOnly: true,
  async run(ctx, { view, securities, days }) {
    const day = today(ctx);
    const { leads, runs, newest, looks } = await load(ctx);
    const inDeep = new Set([...newest].filter(([, l]) => l.stage === "deep" && l.outcome !== "reject").map(([k]) => k));
    const needsBear = await withoutBearCase(ctx, new Set([...inDeep, ...[...newest].filter(([, l]) => l.stage === "assessment" && l.outcome === "advance").map(([k]) => k)]));
    if (view === "bear_case") return { needCaseAgainst: needsBear };

    const known = knownCompanies(newest, looks);
    if (securities) return { known: securities.flatMap((s) => known.get(s) ?? []), neverSeen: securities.filter((s) => !known.has(s)) };

    const show = (list: readonly ResearchLead[]) => list.map((l) => leadView(l, looks.get(listingKey(l))));
    const warnings = pipelineWarnings(leads, runs, day, ctx.now);
    const owned = await ownedAndUnread(ctx, day);
    const isOwned = new Set(owned.map(listingKey));
    const toDeep = [...owned, ...waitingAfter("assessment", [...newest.values(), ...fullCasesWithoutLead(newest, looks, day)], day).filter((l) => !isOwned.has(listingKey(l)))];
    const shortlist = show(waitingAfter("deep", newest.values(), day));
    if (view === "deep") return { warnings, budget: `US$${RUN_BUDGET_USD.deep}`, limits: STAGE_LIMITS.deep, waiting: show(toDeep).map((l) => (isOwned.has(l.security) ? { ...l, owned: true } : l)), shortlist, needCaseAgainst: needsBear };

    if (view === "review") {
      const here = leads.filter((l) => l.recordedOn > addDays(day, -days));
      const ran = startedSince(runs, ctx.now, days);
      return {
        days,
        warnings,
        stages: stageCounts(here),
        cost: { total: usd(costOf(ran)), runs: ran.length, runsWithoutCost: ran.filter((r) => !r.costUsd).length, byStage: Object.fromEntries([...costByStage(ran)].map(([k, v]) => [k, usd(v)])), perQualified: usd(costPerQualified(here, ran)), target: `US$${COST_PER_QUALIFIED_TARGET}`, before: `US$${OLD_COST_PER_QUALIFIED}`, weekBudget: `US$${WEEK_BUDGET_USD}` },
        repeatsMet: ran.reduce((n, r) => n + r.repeats, 0),
        sources: sourceYields(here),
        market: { ...marketSplit(here, day, days), target: ASX_SHARE },
        shortlist,
        runs: ran.map(runView),
      };
    }

    const newestLooksList = [...looks.values()];
    const closes = await laterCloses(ctx.db, newestLooksList);
    const priceHasCome = newestLooksList.flatMap((l) => {
      const later = closes.get(listingKey(l));
      return later && cameDown(l, later) ? [{ security: listingKey(l), lookAgainBelow: l.lookAgainBelow!.toString(), laterClose: later.close.toString(), laterCloseOn: later.on }] : [];
    });
    const dateHasCome = lookAgainDue(newestLooksList, day).map((d) => ({ security: listingKey(d.look), waitedFor: d.look.lookAgainWhen, by: d.due }));
    const asx = asxCompanies((await securityMasterRepository(ctx.db).listActive()).filter((s) => s.exchangeCode === "ASX" && s.type === "stock"));
    return {
      today: day,
      warnings,
      budget: { thisRun: `US$${RUN_BUDGET_USD.daily}`, week: `US$${WEEK_BUDGET_USD}`, spentInSevenDays: usd(costOf(startedSince(runs, ctx.now, 7))), limits: STAGE_LIMITS, exceptionalFrom: EXCEPTIONAL_PRIORITY },
      market: { ...marketSplit(leads, day), target: ASX_SHARE },
      toScreen: show(waitingAfter("discovery", newest.values(), day)),
      toAssess: show(waitingAfter("screen", newest.values(), day)),
      toDeep: toDeep.map((l) => ({ security: listingKey(l), priority: l.priority, now: goesStraightToDeep(l, day), ...(isOwned.has(listingKey(l)) ? { owned: true } : {}) })),
      priceHasCome: { count: priceHasCome.length, first: priceHasCome.slice(0, DUE_SHOWN) },
      dateHasCome: { count: dateHasCome.length, first: dateHasCome.slice(0, DUE_SHOWN) },
      asxUnread: { count: asx.filter((s) => !known.has(`ASX:${s.ticker}`)).length, today: asxToSweep(asx, known, day, SWEEP).map((s) => ({ security: `ASX:${s.ticker}`, name: s.name })) },
      costsToFillIn: runs.filter((r) => r.sessionId && !r.costUsd).map((r) => r.sessionId),
      recentLessons: runs.flatMap((r) => (r.lesson ? [r.lesson] : [])).slice(0, LESSONS),
    };
  },
});

const Score = z.number().int().min(0).max(5);
const Scores = z.object({
  upside: Score.describe("Middle value against price: 0 none, 2 about 25%, 3 about 45%, 5 double or more."),
  early: Score.describe("How little of it is in the price yet: 5 few have noticed, 0 everyone has."),
  likelihood: Score.describe("How likely the middle value is."),
  catalyst: Score.describe("A believable, dated event that would move the price."),
  quality: Score.describe("How good the business is, apart from its price."),
  downside: Score.describe("How well it holds up if this goes wrong: 5 little to lose, 0 could go to nothing."),
  evidence: Score.describe("How much rests on primary sources."),
} satisfies Record<keyof typeof PRIORITY_WEIGHTS, unknown>);

const Lead = z.object({
  security: Listing,
  name: z.string().trim().min(2).max(120).optional().describe("Only for a company Orion does not list."),
  stage: z.enum(RESEARCH_STAGES),
  outcome: z.enum(RESEARCH_OUTCOMES).optional().describe("advance to the next stage, park (good, but waits for a price or event) or reject. Leave out at assessment: it follows from the first look."),
  source: z.enum(Object.keys(LEAD_SOURCES) as [LeadSource, ...LeadSource[]]),
  whatHappened: z.string().trim().min(5).max(400).describe("The event or fact in one sentence, no opinion."),
  eventOn: z.iso.date().optional(),
  evidenceUrl: z.url({ protocol: /^https?$/ }).max(1000).optional(),
  scores: Scores.optional().describe("Needed to advance from screen, assessment or deep."),
  actBy: z.iso.date().optional().describe("The last day acting on it makes sense, such as the day before a result."),
  reason: z.string().trim().min(5).max(600).describe("Why it advances, waits or stops, in one to three plain sentences. At deep: why it is interesting and what should lift the price."),
  risk: z.string().trim().min(5).max(600).optional().describe("What could go wrong and what would prove the case wrong. Needed when deep advances."),
  reopenWhen: z.string().trim().min(3).max(200).optional().describe("What news would bring it back."),
});

export const saveLeads = defineTool({
  name: "save_leads",
  title: "Record how far companies got in the research pipeline",
  description:
    "Records the end of a stage for up to 40 companies: what happened, where the name came from, and whether it goes on, waits or stops. Rows are never changed; the newest counts. A company already rejected or waiting is refused for discovery and screen with the earlier reason, unless eventOn is later than that record (something new happened) or half a year has passed; one on hold is refused for discovery only, so a screen brings it up to date. The others in the call are saved. For assessment and deep, save the rough values with save_first_looks first. An assessment takes its outcome from that look. Deep with outcome advance puts a company on the ranked shortlist. Priority (0 to 100) is worked out by Orion from the scores and only orders reading: it is never a reason to buy. Returns startDeepNow for companies that should not wait for the next deep research session.",
  input: z.object({ leads: z.array(Lead).min(1).max(40) }),
  readOnly: false,
  async run(ctx, { leads: given }) {
    const day = today(ctx);
    const { repo, newest, looks } = await load(ctx);
    const known = knownCompanies(newest, looks);
    const names = await listingNames(ctx, given.filter((l) => !l.name).map((l) => l.security));
    const problems: string[] = [];
    const refused: { security: string; why: string }[] = [];
    const fresh: ResearchLead[] = [];
    for (const l of given) {
      const [exchangeCode, ticker] = l.security.split(":") as [ListingExchange, string];
      const look = looks.get(l.security);
      const companyName = l.name ?? names.get(l.security) ?? look?.companyName;
      const problem = (text: string) => problems.push(`${l.security}: ${text}`);
      if (!companyName) problem("Orion does not know this listing. Check the code, or give the company's name.");
      if (l.eventOn && l.eventOn > day) problem("eventOn is when it happened, so not in the future. Put a coming date in actBy or reopenWhen.");
      const looked = l.stage === "assessment" || l.stage === "deep";
      if (looked && (!look || daysBetween(look.lookedOn, day) > LOOK_FRESH_DAYS)) problem(`save its rough values with save_first_looks first (none in the last ${LOOK_FRESH_DAYS} days).`);
      if (l.stage !== "assessment" && !l.outcome) problem("give an outcome.");
      const outcome = l.stage === "assessment" ? (look ? outcomeOfLook(look) : "reject") : (l.outcome ?? "reject");
      if (l.stage !== "discovery" && outcome === "advance" && !l.scores) problem("give scores to advance it.");
      if (l.stage === "deep" && outcome === "advance" && !l.risk) problem("say what could go wrong and what would prove it wrong (risk).");
      const scores = l.scores ?? null;
      const lead: ResearchLead = {
        exchangeCode,
        ticker,
        companyName: companyName ?? l.security,
        stage: l.stage,
        outcome,
        recordedOn: day,
        source: l.source,
        whatHappened: l.whatHappened,
        eventOn: l.eventOn ? plainDate(l.eventOn) : null,
        evidenceUrl: l.evidenceUrl ?? null,
        scores,
        priority: scores ? priorityOf(scores) : null,
        actBy: l.actBy ? plainDate(l.actBy) : null,
        reason: l.reason,
        risk: l.risk ?? null,
        reopenWhen: l.reopenWhen ?? null,
      };
      const why = whyNotAgain(known, lead, day);
      if (why) refused.push({ security: l.security, why });
      else {
        fresh.push(lead);
        known.set(l.security, { security: l.security, companyName: lead.companyName, on: day, stage: lead.stage, outcome, reason: lead.reason });
      }
    }
    if (problems.length > 0) throw new ToolInputError(`Nothing was saved. ${problems.join(" ")}`);
    await repo.addLeads(fresh, "Saved through the Orion connector");
    return {
      saved: fresh.map((l) => ({ security: listingKey(l), stage: l.stage, outcome: l.outcome, priority: l.priority })),
      refused,
      startDeepNow: fresh.filter((l) => goesStraightToDeep(l, day)).map(listingKey),
      seeAt: `${ctx.origin}/research/discover?show=pipeline`,
    };
  },
});

const Line = z.string().trim().min(3).max(500);

export const saveResearchRun = defineTool({
  name: "save_research_run",
  title: "Record a finished research session",
  description:
    "Every research session ends with this: what it did, where the good names came from, what was wasted or missed, one lesson a later session can act on, and what was changed because of it. Give the session's own id so a later session can fill in what it used; stageTokens is the size of the conversation added in each stage, which shares the cost between stages. In `usage`, fill in tokens and the estimated US dollars of earlier sessions named in costsToFillIn: a cost already on record is never replaced. Never name a company with a finding in `lesson`: writers of independent cases against read lessons.",
  input: z
    .object({
      run: z
        .object({
          kind: z.enum(RUN_KINDS),
          startedAt: z.iso.datetime({ offset: true }),
          sessionId: z.string().regex(/^(session|cse)_[A-Za-z0-9]{10,60}$/).optional(),
          summary: Line,
          repeats: z.number().int().min(0).max(1000).default(0).describe("Names met again that were refused or already known."),
          stageTokens: z.partialRecord(z.enum([...RESEARCH_STAGES, "start", "review"]), z.number().int().min(0).max(5_000_000)).optional(),
          bestSource: Line.optional(),
          wasted: Line.optional(),
          missed: Line.optional(),
          lesson: Line.optional(),
          change: Line.optional(),
        })
        .optional(),
      usage: z
        .array(z.object({ sessionId: z.string().min(10).max(80), tokens: z.number().int().min(0).max(10_000_000_000), costUsd: z.string().regex(/^\d{1,6}(\.\d{1,4})?$/) }))
        .max(40)
        .default([]),
    })
    .refine((i) => i.run || i.usage.length > 0, "Give a run, usage, or both."),
  readOnly: false,
  async run(ctx, { run, usage }) {
    const repo = researchPipelineRepository(ctx.db, ctx.userId);
    if (run && new Date(run.startedAt) > ctx.now) throw new ToolInputError("startedAt is in the future.");
    const context = "Saved through the Orion connector";
    const filledIn = await repo.fillUsage(usage.map((u) => ({ ...u, costUsd: toDecimal(u.costUsd) })), context);
    if (run) {
      const { startedAt, sessionId = null, stageTokens = null, bestSource = null, wasted = null, missed = null, lesson = null, change = null, ...rest } = run;
      await repo.addRun({ ...rest, startedAt: new Date(startedAt), finishedAt: ctx.now, sessionId, stageTokens, bestSource, wasted, missed, lesson, change }, context);
    }
    const [leads, runs] = await Promise.all([repo.leads(), repo.runs()]);
    return { saved: run !== undefined, costFilledInFor: filledIn, warnings: pipelineWarnings(leads, runs, today(ctx), ctx.now) };
  },
});
