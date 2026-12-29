import { addDays, mergeStatements, plainDate, quarterTrends, quarterTurn, type PlainDate, type StatementInput } from "@/core/finance";
import type { EventsRepository, OrionEvent } from "@/core/db/repositories/events";
import { type FilingFlag, filingRedFlag, isNewToOrion } from "@/core/automations/filing-flags";
import type { ScoreRunsRepository } from "@/core/db/repositories/score-runs";
import { ASIC_SHORTS_PROVIDER_ID, SEC_PROVIDER_ID } from "@/core/marketdata";
import type { IdeasRepository } from "@/core/db/repositories/ideas";
import type { PricesRepository } from "@/core/db/repositories/prices";
import type { ValuationsRepository } from "@/core/db/repositories/valuations";
import { directorBuyingSignal, directorSellingSignal, insiderBuyingSignal, priceBelowBearCaseSignal, quarterTurnSignal, redFlagSignal, resultsReactionSignal, shortInterestSignal, substantialHolderSignal, cautiousToneSignal, wordingChangedSignal, SIGNAL_THRESHOLDS, type DirectorSale, type DirectorTrade, type InsiderPurchase, type ShortPosition, type Signal } from "@/core/research/signals";
import { ASX_NOTICES_SOURCE, isPassiveHolder, NoticeDetails, noticeTrades } from "@/core/sources/financial-filings";
import { PermanentJobError, type JobHandler } from "../runner";
import { WORDING_SOURCE, WordingDetails } from "./compare-filing-wording";

export const SCAN_SIGNALS_JOB = "scan-signals";

/**
 * Daily job (intelligence design Phase 1, issue #203): runs the signal rules
 * Orion has data for and records what fires, opening an idea with a first card
 * where the security is not yet an idea. Rules with data in Orion: the last
 * stored close below the bear value of the latest valuation (once per
 * valuation version; needs a quality score of 65+ once one has been run), and
 * short interest turning (ASIC short position events, once per report date).
 * US directors or officers buying on market (Form 4, at most once a month per
 * company), and late reports, auditor changes and withdrawn figures (once per filing).
 * An ASX company announcing a class action (at most once a month per company).
 * Directors of ASX companies buying or selling on market (each at most once a month per company)
 * and new or growing substantial holders (once per notice), from the notices
 * read-asx-notices has read (D-058).
 * A big one-day move on heavy trading when results or guidance came out (once
 * per reaction, D-108).
 * Sales growth and margin both turning in a US company's newest quarter (once
 * per quarter, D-109).
 * Rules on 4C/5B reports are in core/research/signals and get wired as that
 * source is stored.
 * No provider calls.
 */
export function scanSignalsHandler(deps: {
  users: () => Promise<string[]>;
  valuationsFor: (userId: string) => Pick<ValuationsRepository, "latestBearValues">;
  ideasFor: (userId: string) => Pick<IdeasRepository, "recordSignal">;
  prices: Pick<PricesRepository, "latestCloses"> & Partial<Pick<PricesRepository, "closesBetween">>;
  /** Latest quality score per security (score runs, D-041). */
  scoresFor?: (userId: string) => Pick<ScoreRunsRepository, "latestBySecurity">;
  /** Short position events the user can see (ASIC, issue #199). */
  eventsFor?: (userId: string) => Pick<EventsRepository, "between">;
  /** SEC accounts, quarters and years, of the US companies the user follows. */
  usAccountsFor?: (userId: string) => Promise<ReadonlyMap<string, readonly StatementInput[]>>;
}): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError("scan-signals payload needs a day (YYYY-MM-DD)");
    const day = plainDate(payload.day);
    let recorded = 0;
    let opened = 0;
    for (const userId of await deps.users()) {
      const r = await ctx.step(userId, async () => {
        const bears = await deps.valuationsFor(userId).latestBearValues();
        const closes = await deps.prices.latestCloses([...bears.keys()], day);
        const scores = deps.scoresFor ? await deps.scoresFor(userId).latestBySecurity([...bears.keys()]) : new Map();
        const ideas = deps.ideasFor(userId);
        let rec = 0;
        let open = 0;
        for (const [securityId, v] of bears) {
          const close = closes.get(securityId);
          // A close in another currency than the valuation is not comparable; skip rather than convert silently.
          if (!close || close.currency !== v.currency) continue;
          const signal = priceBelowBearCaseSignal({
            price: close.close,
            priceOn: close.date,
            bearValue: v.bearValue,
            currency: v.currency,
            valuationLabel: `valuation version ${v.versionNumber} (${v.asOf})`,
            qualityScore: qualityOf(scores.get(securityId)?.quality),
          });
          if (!signal) continue;
          const out = await ideas.recordSignal(securityId, signal, `valuation:${v.versionId}`, day);
          if (out.recorded) rec += 1;
          if (out.openedIdea) open += 1;
        }
        for (const [securityId, series] of deps.eventsFor ? await shortSeries(deps.eventsFor(userId), day) : new Map<string, ShortPosition[]>()) {
          const signal = shortInterestSignal(series);
          if (!signal) continue;
          const out = await ideas.recordSignal(securityId, signal, `asic:${series.at(-1)!.on}`, day);
          if (out.recorded) rec += 1;
          if (out.openedIdea) open += 1;
        }
        for (const f of deps.eventsFor ? await filingSignals(deps.eventsFor(userId), day) : []) {
          const out = await ideas.recordSignal(f.securityId, f.signal, f.reference, day);
          if (out.recorded) rec += 1;
          if (out.openedIdea) open += 1;
        }
        for (const f of deps.eventsFor && deps.prices.closesBetween ? await resultsReactions(deps.eventsFor(userId), deps.prices.closesBetween, day) : []) {
          const out = await ideas.recordSignal(f.securityId, f.signal, f.reference, day);
          if (out.recorded) rec += 1;
          if (out.openedIdea) open += 1;
        }
        for (const [securityId, statements] of deps.usAccountsFor ? await deps.usAccountsFor(userId) : []) {
          const turn = quarterTurn(quarterTrends(mergeStatements(statements)), day);
          if (!turn) continue;
          const out = await ideas.recordSignal(securityId, quarterTurnSignal(turn), `quarter:${turn.latest.periodEnd}`, day);
          if (out.recorded) rec += 1;
          if (out.openedIdea) open += 1;
        }
        return { rec, open };
      });
      recorded += r.rec;
      opened += r.open;
    }
    return { day, recorded, opened };
  };
}

/** A quality score run's total as a whole number, or null when none has been run or evidence was insufficient. */
function qualityOf(run: { total: { toNumber(): number } | null } | undefined): number | null {
  return run?.total ? run.total.toNumber() : null;
}

/** ASIC short position events of the look-back window, per security, oldest first. */
async function shortSeries(events: Pick<EventsRepository, "between">, day: PlainDate): Promise<Map<string, ShortPosition[]>> {
  const rows = await events.between(addDays(day, -SIGNAL_THRESHOLDS.shortLookbackDays), day);
  const out = new Map<string, ShortPosition[]>();
  for (const e of rows) {
    if (e.kind !== "short_position" || e.source !== ASIC_SHORTS_PROVIDER_ID || typeof e.details.percent !== "string") continue;
    // ASIC publishes about three business days late; Orion knew it when the row was stored.
    const point: ShortPosition = { on: e.occurredOn, percent: e.details.percent, publishedOn: plainDate(e.retrievedAt.toISOString().slice(0, 10)) };
    for (const s of e.securities) out.set(s.id, [...(out.get(s.id) ?? []), point]);
  }
  for (const series of out.values()) series.sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0));
  return out;
}

/** Calendar days of prices read before the oldest notice: enough for 20 days of usual trading. */
const USUAL_TRADING_LOOKBACK_DAYS = 40;

/** Strong price reactions to the results and guidance of the last two weeks. */
async function resultsReactions(events: Pick<EventsRepository, "between">, closesBetween: PricesRepository["closesBetween"], day: PlainDate): Promise<{ securityId: string; signal: Signal; reference: string }[]> {
  const from = addDays(day, -SIGNAL_THRESHOLDS.redFlagDays);
  const notices = (await events.between(from, day)).filter((e) => {
    const amended = typeof e.details.form === "string" && e.details.form.endsWith("/A");
    // Late and withdrawn reports have signals of their own.
    return (e.category === "results" || e.category === "guidance") && !amended && filingRedFlag(e) === null;
  });
  if (notices.length === 0) return [];
  const closes = await closesBetween([...new Set(notices.flatMap((e) => e.securities.map((s) => s.id)))], addDays(from, -USUAL_TRADING_LOOKBACK_DAYS), day);
  const out = new Map<string, { securityId: string; signal: Signal; reference: string }>();
  for (const e of notices) {
    for (const s of e.securities) {
      const days = closes.filter((c) => c.securityId === s.id);
      const currency = days.at(-1)?.currency;
      if (!currency || days.some((d) => d.currency !== currency)) continue;
      const r = resultsReactionSignal({ title: e.title, releasedOn: e.occurredOn }, days, currency);
      // Results often come as two filings a day apart: one reaction, one signal.
      if (r) out.set(`${s.id}|${r.reactedOn}`, { securityId: s.id, signal: r.signal, reference: `results-reaction:${r.reactedOn}` });
    }
  }
  return [...out.values()];
}

/** A Form 4 purchase by a director or officer, or null (sales, grants, amendments, holders of 10% who are neither). */
function insiderPurchase(e: OrionEvent): InsiderPurchase | null {
  const insider = e.details.insider as { owner?: unknown; roles?: unknown; officerTitle?: unknown; boughtValue?: unknown } | undefined;
  if (e.details.form !== "4" || typeof insider?.owner !== "string" || typeof insider.boughtValue !== "string") return null;
  const roles = Array.isArray(insider.roles) ? insider.roles : [];
  if (!roles.includes("director") && !roles.includes("officer")) return null;
  const role = typeof insider.officerTitle === "string" ? insider.officerTitle : roles.includes("officer") ? "officer" : "director";
  return { owner: insider.owner, role, filedOn: e.occurredOn, valueUsd: insider.boughtValue };
}

/** A first Schedule 13D about this company, as a new substantial holder; null for other filings, holders' own stakes elsewhere and holders who only pass shares through. */
function newStake(e: OrionEvent): Signal | null {
  const s = e.details.stake as { holder?: unknown; percent?: unknown; ofThisCompany?: unknown } | undefined;
  if (s?.ofThisCompany !== true || typeof s.holder !== "string" || typeof s.percent !== "string" || isPassiveHolder(s.holder)) return null;
  return substantialHolderSignal({ holder: s.holder, noticeOn: e.occurredOn, beforePercent: "0", afterPercent: s.percent, notice: "Schedule 13D" });
}

/** One class action or insider sale a month per company: the source can list an announcement twice, and the directors' own notices follow it. */
function flagReference(flag: FilingFlag, e: OrionEvent): string {
  const month = e.occurredOn.slice(0, 7);
  return flag === "class_action" ? `class-action:${month}` : flag === "insider_sale" ? `director-selling:${month}` : `event:${e.id}`;
}

/** Signals in the last weeks' stored filings: insider purchases (SEC) and red flags (SEC and ASX). */
async function filingSignals(events: Pick<EventsRepository, "between">, day: PlainDate): Promise<{ securityId: string; signal: Signal; reference: string }[]> {
  const out: { securityId: string; signal: Signal; reference: string }[] = [];
  const purchases = new Map<string, InsiderPurchase[]>();
  const directorTrades = new Map<string, DirectorTrade[]>();
  const directorSales = new Map<string, DirectorSale[]>();
  // The insider and director rules look at their own 30 days.
  for (const e of await events.between(addDays(day, -SIGNAL_THRESHOLDS.redFlagCatchUpDays), day)) {
    const recent = isNewToOrion(e, day, SIGNAL_THRESHOLDS.redFlagDays);
    const bought = e.source === SEC_PROVIDER_ID ? insiderPurchase(e) : null;
    if (bought) for (const s of e.securities) purchases.set(s.id, [...(purchases.get(s.id) ?? []), bought]);
    if (e.source === ASX_NOTICES_SOURCE) {
      const n = NoticeDetails.safeParse(e.details);
      if (!n.success) continue;
      const all = noticeTrades(n.data);
      const trades = all.flatMap((t): DirectorTrade[] => (t.valueAud === null ? [] : [{ director: t.director, disclosedOn: e.occurredOn, onMarket: true, side: t.side, valueAud: t.valueAud }]));
      const sales = all.filter((t) => t.side === "sell").map((t): DirectorSale => ({ director: t.director, disclosedOn: e.occurredOn, valueAud: t.valueAud }));
      const h = n.data.holding;
      // Index funds and custodians cross 5% as money moves through them, which says nothing about the company.
      const holder = h?.status === "read" && h.sameCompany && !h.passive && recent ? substantialHolderSignal({ ...h, noticeOn: e.occurredOn }) : null;
      for (const s of e.securities) {
        if (trades.length > 0) directorTrades.set(s.id, [...(directorTrades.get(s.id) ?? []), ...trades]);
        if (sales.length > 0) directorSales.set(s.id, [...(directorSales.get(s.id) ?? []), ...sales]);
        if (holder) out.push({ securityId: s.id, signal: holder, reference: `event:${e.id}` });
      }
      continue;
    }
    if (e.source === WORDING_SOURCE) {
      const w = WordingDetails.safeParse(e.details);
      if (w.success && w.data.changedALot && recent) {
        const signal = wordingChangedSignal({ ...w.data, filedOn: e.occurredOn, comparedWithFiledOn: plainDate(w.data.comparedWithFiledOn) });
        for (const s of e.securities) out.push({ securityId: s.id, signal, reference: `event:${e.id}` });
      }
      if (w.success && w.data.tone && recent) {
        const signal = cautiousToneSignal({ ...w.data.tone, form: w.data.form, filedOn: e.occurredOn, comparedWithFiledOn: plainDate(w.data.comparedWithFiledOn) });
        for (const s of e.securities) out.push({ securityId: s.id, signal, reference: `event:${e.id}:tone` });
      }
      continue;
    }
    const stake = e.source === SEC_PROVIDER_ID ? newStake(e) : null;
    if (stake && recent) for (const s of e.securities) out.push({ securityId: s.id, signal: stake, reference: `event:${e.id}` });
    // An amended filing repeats old news.
    const amended = typeof e.details.form === "string" && e.details.form.endsWith("/A");
    const flag = amended || !recent ? null : filingRedFlag(e);
    if (flag) for (const s of e.securities) out.push({ securityId: s.id, signal: redFlagSignal(flag, { title: e.title, releasedOn: e.occurredOn }), reference: flagReference(flag, e) });
  }
  for (const [securityId, buys] of purchases) {
    const signal = insiderBuyingSignal(buys, day);
    // One signal a month: later buys in the same month belong to the same story.
    if (signal) out.push({ securityId, signal, reference: `insider-buying:${signal.firstAvailableOn.slice(0, 7)}` });
  }
  for (const [securityId, sales] of directorSales) {
    const signal = directorSellingSignal(sales, day);
    if (signal) out.push({ securityId, signal, reference: `director-selling:${signal.firstAvailableOn.slice(0, 7)}` });
  }
  for (const [securityId, trades] of directorTrades) {
    const signal = directorBuyingSignal(trades, day);
    if (signal) out.push({ securityId, signal, reference: `director-buying:${signal.firstAvailableOn.slice(0, 7)}` });
  }
  return out;
}
