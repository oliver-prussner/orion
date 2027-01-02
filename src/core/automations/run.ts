import type { AlertRow, AutomationRow, AutomationRunRow, AutomationsRepository, NewAlert, RunFinish } from "@/core/db/repositories/automations";
import type { CalendarEntry } from "@/core/catalysts/calendar";
import { readableTitle, withoutRepeats } from "@/core/events/routine";
import { eventOrigin, typedIn, type EventsRepository, type OrionEvent } from "@/core/db/repositories/events";
import type { PricesRepository } from "@/core/db/repositories/prices";
import {
  addDays,
  compareDates,
  AlertRuleError,
  evaluateMarginOfSafety,
  evaluatePriceMove,
  evaluatePriceThreshold,
  eventsDue,
  whenFrom,
  meetsMateriality,
  newlyFired,
  type AlertRule,
  type CloseObservation,
  type IntrinsicValue,
  type PlainDate,
  type RuleResult,
  type RuleStatus,
  exactPriceText,
} from "@/core/finance";
import { ASX_CASH_SOURCE, ASX_NOTICES_SOURCE, NoticeDetails, noticeTrades } from "@/core/sources/financial-filings";
import type { NewPick } from "@/core/research/picks";
import { SIGNAL_THRESHOLDS } from "@/core/research/signals";
import { triageEvent } from "@/core/events/triage";
import type { CurrentThesis } from "@/core/theses/current";
import { brokenSummary } from "@/core/theses/current";
import { BIAS_LABELS, type BiasFlag } from "@/core/research/bias-checks";
import type { ConcentrationContext } from "@/core/research/bias-inputs";
import { AutomationConfigError, catalystReminderConfig, eventsConfig, ruleFor, thesisBrokenConfig } from "./config";
import { summarisePortfolio, type PortfolioSummaryDeps } from "./summary";
import { alertLevel } from "./levels";
import { CLAIMS_MAX_AGE_DAYS, RESULTS_DEADLINE_DAYS, BIG_NEWS_CATCH_UP_DAYS, RISK_SIGNAL_LABELS, riskSignals, SHARE_COUNT_LOOKBACK_DAYS, SHORTS_LOOKBACK_DAYS, type BigNews, type LinkedEvent, type RiskSignal, type RiskSignalInputs } from "./risk-signals";
import { filingRedFlag, flaggedFilings, isNewToOrion } from "./filing-flags";

/**
 * Runs one automation (C3, issues #94 and #95): works out its securities,
 * evaluates the rule on stored prices with the finance library, raises alerts
 * only for targets that newly fired at or above the automation's materiality
 * floor, and records the run. Reads data only; never trades or moves money.
 */

export interface SecurityLabel {
  readonly id: string;
  readonly ticker: string;
  readonly name: string;
}

export interface AutomationRunDeps {
  readonly automations: AutomationsRepository;
  readonly prices: Pick<PricesRepository, "latestCloses" | "closesBetween">;
  /** Securities on one of the user's watchlists. */
  readonly watchlistSecurities: (watchlistId: string) => Promise<string[]>;
  readonly securityLabels: (ids: readonly string[]) => Promise<Map<string, SecurityLabel>>;
  /** Latest published intrinsic value per share, or null (until the valuation store exists, always null). */
  readonly intrinsicValue: (securityId: string, runDate: PlainDate) => Promise<IntrinsicValue | null>;
  /** The buy-below price (D-041) from the latest valuation's expected returns and the policy's required return, shaped as a value. */
  readonly buyBelowValue: (securityId: string, runDate: PlainDate) => Promise<IntrinsicValue | null>;
  /** Data for the daily portfolio summary. */
  readonly portfolio: PortfolioSummaryDeps;
  /** The catalyst calendar (typed-in, expected and market dates, issue #115), for reminders. Without ids: everything ollie follows plus market dates. */
  readonly calendar: (today: PlainDate, to: PlainDate, securityIds?: readonly string[]) => Promise<CalendarEntry[]>;
  /** Events the user can see (typed entries and public sources), for event alerts. */
  readonly events: Pick<EventsRepository, "between">;
  /** Securities ollie holds and watches, for event triage (issue #201). */
  readonly interest: (today: PlainDate) => Promise<{ readonly held: ReadonlySet<string>; readonly watched: ReadonlySet<string> }>;
  /** Current thesis and its health per security (all of the user's theses without ids). */
  readonly theses: (securityIds?: readonly string[]) => Promise<Map<string, CurrentThesis>>;
  /** Bias checks (issue #197): securities with theses or decisions, and the flags for one. */
  readonly bias: {
    readonly securities: () => Promise<string[]>;
    readonly flags: (securityId: string, today: PlainDate, context?: ConcentrationContext | null) => Promise<readonly BiasFlag[]>;
    /** Values the portfolio once per run for the concentration check. */
    readonly context: (today: PlainDate) => Promise<ConcentrationContext | null>;
  };
  /** Published research versions with a review date, for risk signals (#251). */
  readonly reviews: (securityIds?: readonly string[]) => Promise<RiskSignalInputs["reviews"]>;
  /** Latest published research with sourced claims older than `cutoff`. */
  readonly agedClaims: (cutoff: PlainDate, securityIds?: readonly string[]) => Promise<RiskSignalInputs["agedClaims"]>;
  /** Securities held in any of ollie's accounts on a date, for alert levels (none when absent). */
  readonly heldSecurities?: (today: PlainDate) => Promise<ReadonlySet<string>>;
  /** Companies linked to each held or watched one through the user's own relationships (read-through news). */
  readonly linkedCompanies?: () => Promise<readonly { securityId: string; relatedId: string; relatedLabel: string; via: string }[]>;
  /** Warnings the daily signal scan recorded from `since` on for companies the user owns or watches. */
  readonly scanWarnings?: (since: PlainDate) => Promise<NonNullable<RiskSignalInputs["warnings"]>>;
  /** Companies the daily scoring has just turned into one of Orion's picks. */
  readonly newPicks?: (today: PlainDate) => Promise<readonly NewPick[]>;
  /** Pushes new alerts to ollie's devices (absent when push is not set up). Failures never fail the run. */
  readonly notify?: (alerts: readonly AlertRow[]) => Promise<unknown>;
  readonly now?: () => Date;
}

export interface TargetResult {
  status: RuleStatus | "error";
  reason: string;
  materiality: RuleResult["materiality"];
}

export type AutomationRunOutcome =
  | { status: "skipped"; reason: string }
  | { status: "succeeded" | "failed"; run: AutomationRunRow; alertsRaised: number };

/** Payload-safe JSON copy of a rule result's evidence. */
function evidenceJson(evidence: readonly CloseObservation[]) {
  return evidence.map((e) => ({ date: e.date, close: e.close.toString(), currency: e.currency, provider: e.provider }));
}

function titleFor(rule: AlertRule, label: SecurityLabel | undefined, result: RuleResult): string {
  const code = label?.ticker ?? "Security";
  switch (rule.kind) {
    case "price_threshold":
      return `${code} closed ${rule.direction} ${exactPriceText(rule.level, rule.currency)}`;
    case "price_move": {
      const change = result.figures.change ?? "0";
      return `${code} moved ${change.startsWith("-") ? "down" : "up"} more than ${rule.threshold.times(100).toFixed()}%`;
    }
    case "margin_of_safety":
      if (rule.basis === "buy_below") return rule.minMargin.isZero() ? `${code} is at or below its buy-below price` : `${code} is ${rule.minMargin.times(100).toFixed()}% or more below its buy-below price`;
      return `${code} is ${rule.minMargin.times(100).toFixed()}% or more below your valuation`;
  }
}

async function targets(deps: AutomationRunDeps, automation: AutomationRow): Promise<string[]> {
  if (automation.securityId) return [automation.securityId];
  if (automation.watchlistId) return deps.watchlistSecurities(automation.watchlistId);
  throw new AutomationConfigError("This automation has no security or watchlist to watch");
}

async function evaluate(deps: AutomationRunDeps, rule: AlertRule, ids: readonly string[], runDate: PlainDate) {
  const results = new Map<string, RuleResult | { error: string }>();
  if (rule.kind === "price_move") {
    const closes = await deps.prices.closesBetween(ids, addDays(runDate, -(rule.lookbackDays + 10)), runDate);
    for (const id of ids) {
      const own = closes.filter((c) => c.securityId === id);
      results.set(id, safely(() => evaluatePriceMove(rule, own)));
    }
    return results;
  }
  const latest = await deps.prices.latestCloses(ids, runDate);
  for (const id of ids) {
    const close = latest.get(id) ?? null;
    if (rule.kind === "price_threshold") {
      results.set(id, safely(() => evaluatePriceThreshold(rule, close)));
    } else {
      const value = rule.basis === "buy_below" ? await deps.buyBelowValue(id, runDate) : await deps.intrinsicValue(id, runDate);
      results.set(id, safely(() => evaluateMarginOfSafety(rule, close, value)));
    }
  }
  return results;
}

/** A bad rule or inconsistent data for one security is recorded for it; it does not stop the others. */
function safely(fn: () => RuleResult): RuleResult | { error: string } {
  try {
    return fn();
  } catch (error) {
    if (error instanceof AlertRuleError) return { error: error.message };
    throw error;
  }
}

function previousStatuses(run: AutomationRunRow | null): Map<string, RuleStatus> {
  const out = new Map<string, RuleStatus>();
  const results = (run?.results ?? {}) as Record<string, { status?: string }>;
  for (const [target, r] of Object.entries(results)) {
    if (r?.status === "fired" || r?.status === "clear" || r?.status === "insufficient_data") out.set(target, r.status);
  }
  return out;
}

function saidBy(e: Pick<OrionEvent, "manual" | "source" | "sourceDescription" | "details">): string {
  return typedIn(e) ? `typed in from ${e.sourceDescription}` : eventOrigin(e);
}

function plural(n: number, word: string, many = `${word}s`): string {
  return `${n} ${n === 1 ? word : many}`;
}

export async function runAutomation(
  deps: AutomationRunDeps,
  automation: AutomationRow,
  options: { trigger: "schedule" | "manual"; runDate: PlainDate; jobId?: string | null },
): Promise<AutomationRunOutcome> {
  const now = deps.now ?? (() => new Date());
  const run = await deps.automations.startRun({
    automationId: automation.id,
    trigger: options.trigger,
    runDate: options.runDate,
    jobId: options.jobId ?? null,
    startedAt: now(),
  });
  if (!run) return { status: "skipped", reason: `Already ran on ${options.runDate}` };
  const finishRun = async (runId: string, finish: RunFinish, at: Date) =>
    deps.automations.finishRun(runId, finish.alerts && finish.alerts.length > 0 ? { ...finish, alerts: await withLevels(deps, automation.kind, finish.alerts, options.runDate) } : finish, at);

  try {
    if (automation.kind === "portfolio_summary") {
      if (!automation.accountId) throw new AutomationConfigError("Choose the account to summarise");
      const outcome = await summarisePortfolio(deps.portfolio, automation.accountId, options.runDate);
      const alerts: NewAlert[] =
        outcome.alert && meetsMateriality(outcome.alert.materiality, automation.minMateriality)
          ? [{ ...outcome.alert, dedupeKey: `${automation.id}:summary:${options.runDate}` }]
          : [];
      const finished = await finishRun(
        run.id,
        {
          status: "succeeded",
          results: { [automation.accountId]: { status: outcome.status, reason: outcome.summary, materiality: outcome.alert?.materiality ?? "info", figures: outcome.figures } },
          summary: outcome.summary,
          alerts,
        },
        now(),
      );
      await notifySafely(deps, finished.alerts);
      return { status: "succeeded", run: finished.run, alertsRaised: finished.alerts.length };
    }
    if (automation.kind === "risk_signals") {
      const finished = await finishRun(run.id, { status: "succeeded", ...(await checkRiskSignals(deps, automation, options.runDate)) }, now());
      await notifySafely(deps, finished.alerts);
      return { status: "succeeded", run: finished.run, alertsRaised: finished.alerts.length };
    }
    if (automation.kind === "bias_review") {
      const finished = await finishRun(run.id, { status: "succeeded", ...(await reviewBiases(deps, automation, options.runDate)) }, now());
      await notifySafely(deps, finished.alerts);
      return { status: "succeeded", run: finished.run, alertsRaised: finished.alerts.length };
    }
    if (automation.kind === "thesis_broken") {
      const finished = await finishRun(run.id, { status: "succeeded", ...(await checkTheses(deps, automation, run.id, options.runDate)) }, now());
      await notifySafely(deps, finished.alerts);
      return { status: "succeeded", run: finished.run, alertsRaised: finished.alerts.length };
    }
    if (automation.kind === "catalyst_reminder" || automation.kind === "events") {
      const outcome = automation.kind === "catalyst_reminder" ? await remindCatalysts(deps, automation, options.runDate) : await alertEvents(deps, automation, options.runDate);
      const finished = await finishRun(run.id, { status: "succeeded", ...outcome }, now());
      await notifySafely(deps, finished.alerts);
      return { status: "succeeded", run: finished.run, alertsRaised: finished.alerts.length };
    }
    const rule = ruleFor(automation.kind, automation.config);
    const ids = await targets(deps, automation);
    const evaluated = await evaluate(deps, rule, ids, options.runDate);
    const labels = await deps.securityLabels(ids);

    const results: Record<string, TargetResult> = {};
    const current = new Map<string, RuleStatus>();
    for (const [id, r] of evaluated) {
      if ("error" in r) {
        results[id] = { status: "error", reason: r.error, materiality: "info" };
      } else {
        results[id] = { status: r.status, reason: r.reason, materiality: r.materiality };
        current.set(id, r.status);
      }
    }

    const previous = previousStatuses(await deps.automations.previousFinishedRun(automation.id, run.id));
    const alerts: NewAlert[] = [];
    for (const id of newlyFired(previous, current)) {
      const r = evaluated.get(id) as RuleResult;
      if (!meetsMateriality(r.materiality, automation.minMateriality)) continue;
      alerts.push({
        securityId: id,
        materiality: r.materiality,
        title: titleFor(rule, labels.get(id), r),
        reason: r.reason,
        figures: { ...r.figures },
        evidence: evidenceJson(r.evidence),
        dedupeKey: `${automation.id}:${id}:${options.runDate}`,
      });
    }

    const counts = { fired: 0, noData: 0, errors: 0 };
    for (const r of Object.values(results)) {
      if (r.status === "fired") counts.fired++;
      if (r.status === "insufficient_data") counts.noData++;
      if (r.status === "error") counts.errors++;
    }
    const parts = [`Checked ${plural(ids.length, "security", "securities")}`, `${counts.fired} met the rule`];
    const problems: string[] = [];
    if (counts.noData > 0) problems.push(`${counts.noData} without enough data`);
    if (counts.errors > 0) problems.push(`${plural(counts.errors, "error")}`);
    const finished = await finishRun(
      run.id,
      { status: "succeeded", results, summary: (raised) => `${[...parts, plural(raised, "new alert"), ...problems].join(", ")}.`, alerts },
      now(),
    );
    await notifySafely(deps, finished.alerts);
    return { status: "succeeded", run: finished.run, alertsRaised: finished.alerts.length };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const finished = await finishRun(run.id, { status: "failed", error: message, summary: "Run failed." }, now());
    return { status: "failed", run: finished.run, alertsRaised: 0 };
  }
}

/**
 * Catalyst reminders (D3, issue #115): one alert per calendar date once it
 * falls within the window: dates ollie typed in, expected reporting dates,
 * declared dividends and (for an automation on everything) RBA decisions and
 * index rebalances. Each says where the date comes from and which thesis
 * pillars to watch. The dedupe key holds the date, so a moved date re-arms its
 * reminder; a repeat run raises nothing new.
 */
async function remindCatalysts(deps: AutomationRunDeps, automation: AutomationRow, runDate: PlainDate) {
  const parsed = catalystReminderConfig.safeParse(automation.config);
  if (!parsed.success) throw new AutomationConfigError(parsed.error.issues[0]?.message ?? "Invalid reminder settings");
  const { daysBefore } = parsed.data;
  const ids = automation.securityId || automation.watchlistId ? await targets(deps, automation) : undefined;
  const due = eventsDue(await deps.calendar(runDate, addDays(runDate, daysBefore), ids), runDate, daysBefore);
  const results: Record<string, TargetResult> = {};
  const alerts: NewAlert[] = [];
  for (const e of due) {
    const when = whenFrom(runDate, e.eventDate);
    const watch = e.watch.length > 0 ? ` Watch: ${e.watch.join("; ")}.` : "";
    const reason = `${e.title} on ${e.eventDate} (${e.confirmed ? "confirmed" : "expected date"}). Source: ${e.sourceDescription}${/[.!?]$/.test(e.sourceDescription) ? "" : "."}${watch}`;
    // Typed-in, confirmed and thesis-linked dates ask for a look; the rest are for the record.
    const materiality = e.manual || e.confirmed || e.watch.length > 0 ? (e.kind === "index_rebalance" ? "info" : "notable") : "info";
    results[e.id] = { status: "fired", reason, materiality };
    if (!meetsMateriality(materiality, automation.minMateriality)) continue;
    alerts.push({
      securityId: e.securityId,
      materiality,
      title: `${e.ticker ?? "Market"}: ${e.title} ${when}`,
      reason,
      figures: { eventId: e.id, eventDate: e.eventDate, kind: e.kind, confirmed: e.confirmed, watch: e.watch },
      evidence: [{ source: e.sourceDescription, url: e.sourceUrl }],
      dedupeKey: `${automation.id}:catalyst:${e.id}:${e.eventDate}`,
    });
  }
  const window = daysBefore === 0 ? "today" : `in the next ${plural(daysBefore, "day")}`;
  return { results, alerts, summary: `${plural(due.length, "event")} ${window}.` };
}

/**
 * Broken-pillar alerts (issue #191): one alert when a thesis turns broken,
 * edge-triggered per security like the price rules, so a thesis that stays
 * broken alerts once and can alert again after it recovers.
 */
async function checkTheses(deps: AutomationRunDeps, automation: AutomationRow, runId: string, runDate: PlainDate) {
  const parsed = thesisBrokenConfig.safeParse(automation.config);
  if (!parsed.success) throw new AutomationConfigError(parsed.error.issues[0]?.message ?? "Invalid thesis alert settings");
  const ids = automation.securityId || automation.watchlistId ? await targets(deps, automation) : undefined;
  const theses = await deps.theses(ids);
  const labels = await deps.securityLabels([...theses.keys()]);
  const results: Record<string, TargetResult> = {};
  const current = new Map<string, RuleStatus>();
  for (const [securityId, { state }] of theses) {
    if (state.health === null) continue;
    const broken = state.health === "broken";
    const reason = broken ? brokenSummary(state).join(" ") : state.health === "watch" ? "Some indicators have no data or check yet." : "Every pillar holds.";
    results[securityId] = { status: broken ? "fired" : "clear", reason, materiality: broken ? "material" : "info" };
    current.set(securityId, broken ? "fired" : "clear");
  }
  const previous = previousStatuses(await deps.automations.previousFinishedRun(automation.id, runId));
  const alerts: NewAlert[] = [];
  for (const securityId of newlyFired(previous, current)) {
    if (!meetsMateriality("material", automation.minMateriality)) continue;
    const { thesis } = theses.get(securityId)!;
    alerts.push({
      securityId,
      materiality: "material",
      title: `${labels.get(securityId)?.ticker ?? "Security"}: one of your reasons no longer holds`,
      reason: results[securityId]!.reason,
      figures: { thesisId: thesis.id, versionNumber: thesis.versionNumber },
      evidence: [{ source: `Your reasons, version ${thesis.versionNumber}, and their latest checks` }],
      dedupeKey: `${automation.id}:thesis:${thesis.id}:${runDate}`,
    });
  }
  const brokenCount = [...current.values()].filter((s) => s === "fired").length;
  return { results, alerts, summary: (raised: number) => `Checked ${plural(current.size, "company with written reasons", "companies with written reasons")}, ${brokenCount} broken, ${plural(raised, "new alert")}.` };
}

const EVENT_KIND_LABELS: Record<string, string> = {
  announcement: "Announcement",
  filing: "Filing",
  insider_trade: "Insider trade",
  short_position: "Short position",
  macro_release: "Data release",
  shared_link: "Shared link",
  public_record: "Public record",
};

/**
 * Event alerts (issue #199, replacing the announcements rule of draft PR 178):
 * one alert per event that happened in the look-back window on the
 * automation's securities (or every event the user can see). Material events
 * alert as material, the rest as notable. The dedupe key is the event, so each
 * alerts once whatever the window.
 */
async function alertEvents(deps: AutomationRunDeps, automation: AutomationRow, runDate: PlainDate) {
  const parsed = eventsConfig.safeParse(automation.config);
  if (!parsed.success) throw new AutomationConfigError(parsed.error.issues[0]?.message ?? "Invalid event settings");
  const { lookbackDays, materialOnly } = parsed.data;
  const ids = automation.securityId || automation.watchlistId ? await targets(deps, automation) : undefined;
  const found = await deps.events.between(addDays(runDate, -lookbackDays), runDate, ids);
  const results: Record<string, TargetResult> = {};
  const alerts: NewAlert[] = [];
  // Triage (issue #201): rate each event against what ollie holds, watches and
  // believes (thesis pillars), and say why.
  const linked = [...new Set(found.flatMap((e) => e.securities.map((s) => s.id)))];
  const known = found.length > 0 ? await deps.interest(runDate) : { held: new Set<string>(), watched: new Set<string>() };
  // Securities the automation names count as watched: ollie asked for them.
  const interest = { held: known.held, watched: new Set([...known.watched, ...(ids ?? [])]) };
  const theses = linked.length > 0 ? await deps.theses(linked) : new Map<string, CurrentThesis>();
  for (const e of found) {
    const triage = triageEvent(
      { kind: e.kind, category: e.category, title: e.title, sourceMateriality: e.materiality },
      e.securities.map((s) => ({
        securityId: s.id,
        ticker: s.ticker,
        held: interest.held.has(s.id),
        onWatchlist: interest.watched.has(s.id),
        pillars: (theses.get(s.id)?.state.pillars ?? []).map(({ pillar }) => ({ title: pillar.title, killCriteria: pillar.killCriteria, indicatorLabels: pillar.indicators.map((i) => i.label) })),
      })),
    );
    if (materialOnly && triage.materiality !== "material") continue;
    const materiality = triage.materiality;
    const source = saidBy(e);
    const reason = `${EVENT_KIND_LABELS[e.kind] ?? "Event"} on ${e.occurredOn}, rated ${materiality}. ${triage.reasons.join(" ")} Source: ${source}.`;
    results[e.id] = { status: "fired", reason, materiality };
    if (!meetsMateriality(materiality, automation.minMateriality)) continue;
    const codes = e.securities.map((s) => s.ticker).join(", ") || "Market";
    alerts.push({
      securityId: e.securities.length === 1 ? e.securities[0]!.id : null,
      materiality,
      title: `${codes}: ${readableTitle(e)}`.slice(0, 200),
      reason: reason.slice(0, 2000),
      figures: {
        eventId: e.id,
        occurredOn: e.occurredOn,
        kind: e.kind,
        category: e.category,
        sourceMateriality: e.materiality,
        pillars: triage.matches.map((m) => ({ securityId: m.securityId, pillar: m.pillarTitle, killCriteria: m.killCriteria, why: m.why })),
      },
      evidence: [{ source, url: e.url }],
      dedupeKey: `${automation.id}:event:${e.id}`,
    });
  }
  const scope = "event";
  return { results, alerts, summary: (raised: number) => `${plural(found.length, scope)} in the last ${plural(lookbackDays, "day")}, ${plural(raised, "new alert")}.` };
}

/**
 * Bias review (issue #197): one alert per bias flag on the securities with
 * ollie's theses or decisions (or the chosen security or watchlist). The dedupe
 * key names the flag and its records, so each flag is raised once.
 */
async function reviewBiases(deps: AutomationRunDeps, automation: AutomationRow, runDate: PlainDate) {
  const ids = automation.securityId || automation.watchlistId ? await targets(deps, automation) : await deps.bias.securities();
  const labels = await deps.securityLabels(ids);
  const context = await deps.bias.context(runDate);
  const results: Record<string, TargetResult> = {};
  const alerts: NewAlert[] = [];
  let count = 0;
  for (const id of ids) {
    const flags = await deps.bias.flags(id, runDate, context);
    count += flags.length;
    results[id] = flags.length === 0 ? { status: "clear", reason: "No bias flags.", materiality: "info" } : { status: "fired", reason: flags.map((f) => f.message).join(" "), materiality: "notable" };
    if (!meetsMateriality("notable", automation.minMateriality)) continue;
    for (const f of flags) {
      alerts.push({
        securityId: id,
        materiality: "notable",
        title: `${labels.get(id)?.ticker ?? "Security"}: ${BIAS_LABELS[f.kind]}`,
        reason: f.message,
        figures: { kind: f.kind, on: f.on, records: [...f.records] },
        evidence: f.records.map((r) => ({ record: r })),
        dedupeKey: `${automation.id}:bias:${f.kind}:${f.records.join(",")}`,
      });
    }
  }
  return { results, alerts, summary: `Checked ${plural(ids.length, "security", "securities")}, ${plural(count, "bias flag")}.` };
}

/** Calendar dates on which a company reports figures. */
const REPORTING_KINDS: ReadonlySet<CalendarEntry["kind"]> = new Set(["results", "half_year_results", "quarterly_report", "annual_filing", "quarterly_filing"]);

/**
 * Risk signals (issue #251): research review due, aged research claims, over the policy limit,
 * short position rising, insider selling, results coming up. Each signal raises one
 * alert (its dedupe key names the version, policy version, event or date).
 */
async function checkRiskSignals(deps: AutomationRunDeps, automation: AutomationRow, runDate: PlainDate) {
  const ids = automation.securityId || automation.watchlistId ? await targets(deps, automation) : undefined;
  const scoped = (id: string) => ids === undefined || ids.includes(id);
  const [reviews, agedClaims, context, recentEvents, catalysts] = await Promise.all([
    deps.reviews(ids),
    deps.agedClaims(addDays(runDate, -CLAIMS_MAX_AGE_DAYS), ids),
    deps.bias.context(runDate),
    deps.events.between(addDays(runDate, -SIGNAL_THRESHOLDS.redFlagCatchUpDays), runDate, ids),
    deps.calendar(runDate, addDays(runDate, RESULTS_DEADLINE_DAYS), ids),
  ]);
  const weekFrom = addDays(runDate, -SHORTS_LOOKBACK_DAYS);
  const events = recentEvents.filter((e) => compareDates(e.occurredOn, weekFrom) >= 0);
  const directorSales = recentEvents.flatMap((e) => {
    const notice = e.source === ASX_NOTICES_SOURCE ? NoticeDetails.safeParse(e.details) : null;
    if (!notice?.success) return [];
    const sales = noticeTrades(notice.data).filter((x) => x.side === "sell");
    return e.securities.filter((s) => scoped(s.id)).flatMap((s) => sales.map((x) => ({ eventId: e.id, securityId: s.id, director: x.director, disclosedOn: e.occurredOn, valueAud: x.valueAud, url: e.url })));
  });
  const shorts = events
    .filter((e) => e.kind === "short_position")
    .flatMap((e) =>
      e.securities.filter((s) => scoped(s.id)).map((s) => ({
        eventId: e.id,
        securityId: s.id,
        occurredOn: e.occurredOn,
        percent: typeof e.details.percent === "string" ? e.details.percent : "?",
        changePoints: typeof e.details.changePoints === "string" ? e.details.changePoints : null,
        material: e.materiality === "material",
        source: saidBy(e),
        url: e.url,
      })),
    );
  const countsFrom = addDays(runDate, -SHARE_COUNT_LOOKBACK_DAYS);
  const shareCounts = recentEvents
    .filter((e) => e.details.record === "share_count" && compareDates(e.occurredOn, countsFrom) >= 0)
    .flatMap((e) =>
      e.securities.filter((s) => scoped(s.id)).map((s) => ({ eventId: e.id, securityId: s.id, title: e.title, occurredOn: e.occurredOn, up: e.details.up === true, split: e.details.split === true, material: e.materiality === "material", source: saidBy(e), url: e.url })),
    );
  const lowCash = recentEvents
    .filter((e) => e.source === ASX_CASH_SOURCE && (e.materiality === "notable" || e.materiality === "material"))
    .flatMap((e) => e.securities.filter((s) => scoped(s.id)).map((s) => ({ eventId: e.id, securityId: s.id, title: e.title, quarterEnded: String(e.details.quarterEnded), occurredOn: e.occurredOn, material: e.materiality === "material", source: saidBy(e), url: e.url })));
  const insiderSales = events
    .filter((e) => e.kind === "insider_trade" && typeof e.details.insider === "object" && e.details.insider !== null)
    .flatMap((e) => {
      const i = e.details.insider as Record<string, unknown>;
      if (typeof i.soldValue !== "string" || !/^\d+(\.\d+)?$/.test(i.soldValue) || /^0+(\.0+)?$/.test(i.soldValue)) return [];
      return e.securities.filter((s) => scoped(s.id)).map((s) => ({
        eventId: e.id,
        securityId: s.id,
        occurredOn: e.occurredOn,
        owner: typeof i.owner === "string" ? i.owner : "An insider",
        soldValue: i.soldValue as string,
        underPlan: i.underPlan === true,
        url: e.url,
      }));
    });
  const results = catalysts
    .filter((c): c is CalendarEntry & { securityId: string } => c.securityId !== null && REPORTING_KINDS.has(c.kind))
    .map((c) => ({
      catalystId: c.id,
      securityId: c.securityId,
      eventDate: c.eventDate,
      confirmed: c.confirmed,
      source: c.sourceDescription,
      ...(c.kind === "quarterly_report" ? { what: "quarterly report" } : {}),
      atDeadline: c.atDeadline === true,
      expected: c.id.startsWith("expected:"),
      watch: c.watch,
    }));
  const concentration = context ? { ...context, weights: new Map([...context.weights].filter(([id]) => scoped(id))) } : null;
  // A red flag Orion only received this week is as new to ollie as one filed this week; a quiet release time weeks ago is not.
  const late = recentEvents.filter((e) => !events.includes(e) && isNewToOrion(e, runDate, SHORTS_LOOKBACK_DAYS));
  const bigNews = await bigNewsAtFollowed(deps, [...events, ...late.filter((e) => compareDates(e.occurredOn, addDays(runDate, -BIG_NEWS_CATCH_UP_DAYS)) >= 0)], runDate, scoped);
  const told = new Set(bigNews.map((n) => n.eventId));
  const filings = [...flaggedFilings(events, recentEvents).filter((f) => f.flag !== null || !told.has(f.eventId)), ...flaggedFilings(late, recentEvents).filter((f) => f.flag !== null)]
    .map((f) => ({ ...f, securityIds: f.securityIds.filter(scoped) }))
    .filter((f) => f.securityIds.length > 0);
  const linked = await linkedEvents(deps, runDate, scoped);
  const newPicks = (await newPicksOrNone(deps, runDate)).filter((p) => scoped(p.securityId));
  const warnings = (await warningsOrNone(deps, addDays(runDate, -SHORTS_LOOKBACK_DAYS))).filter((w) => scoped(w.securityId));
  const allIds = [...new Set([...bigNews.map((n) => n.securityId), ...warnings.map((w) => w.securityId), ...newPicks.map((p) => p.securityId), ...linked.map((l) => l.securityId), ...filings.flatMap((f) => f.securityIds), ...reviews.map((r) => r.securityId), ...agedClaims.map((c) => c.securityId), ...(concentration ? concentration.weights.keys() : []), ...shorts.map((s) => s.securityId), ...shareCounts.map((s) => s.securityId), ...lowCash.map((c) => c.securityId), ...insiderSales.map((s) => s.securityId), ...directorSales.map((s) => s.securityId), ...results.map((r) => r.securityId)])];
  const labels = await deps.securityLabels(allIds);
  const fired = riskSignals({ today: runDate, tickers: new Map([...labels].map(([id, l]) => [id, l.ticker])), reviews, agedClaims, concentration, shorts, shareCounts, lowCash, insiderSales, directorSales, results, filings, linked, warnings, newPicks, bigNews });
  const resultsBySignal: Record<string, TargetResult> = {};
  const alerts: NewAlert[] = [];
  for (const f of fired) {
    resultsBySignal[f.key] = { status: "fired", reason: f.reason, materiality: f.materiality };
    if (!meetsMateriality(f.materiality, automation.minMateriality)) continue;
    alerts.push({ securityId: f.securityId, materiality: f.materiality, title: f.title, reason: f.reason, figures: f.figures, evidence: f.evidence, dedupeKey: `${automation.id}:risk:${f.key}` });
  }
  const counts = (Object.keys(RISK_SIGNAL_LABELS) as RiskSignal[]).map((s) => [s, fired.filter((f) => f.signal === s).length] as const).filter(([, n]) => n > 0);
  const found = counts.length === 0 ? "no risk signals" : counts.map(([s, n]) => `${RISK_SIGNAL_LABELS[s].toLowerCase()} ${n}`).join(", ");
  return { results: resultsBySignal, alerts, summary: (raised: number) => `Checked ${found}, ${plural(raised, "new alert")}.` };
}

/**
 * Takeovers, capital raisings, forecasts, results and other material
 * announcements at companies the user owns or watches (D-189), once per story.
 * Left out when a red flag or the daily scan's wording check raises its own alert.
 */
async function bigNewsAtFollowed(deps: AutomationRunDeps, events: readonly OrionEvent[], runDate: PlainDate, scoped: (id: string) => boolean): Promise<BigNews[]> {
  // First stored first, so a second copy arriving tomorrow is the one left out.
  const inOrder = [...events].sort((a, b) => a.retrievedAt.getTime() - b.retrievedAt.getTime());
  const material = withoutRepeats(inOrder).filter((e) => e.status === "active" && e.materiality === "material" && (e.kind === "announcement" || e.kind === "filing") && e.source !== "sec-wording" && filingRedFlag(e) === null);
  if (material.length === 0) return [];
  const { held, watched } = await deps.interest(runDate);
  return material.flatMap((e) =>
    e.securities
      .filter((s) => scoped(s.id) && (held.has(s.id) || watched.has(s.id)))
      .map((s) => ({ eventId: e.id, securityId: s.id, kind: e.kind, category: e.category, title: readableTitle(e), occurredOn: e.occurredOn, source: saidBy(e), url: e.url })),
  );
}

/** New picks; a failure here leaves the warnings running. */
async function newPicksOrNone(deps: AutomationRunDeps, runDate: PlainDate): Promise<readonly NewPick[]> {
  try {
    return (await deps.newPicks?.(runDate)) ?? [];
  } catch (error) {
    console.error("New picks for alerts failed", error instanceof Error ? error.message : error);
    return [];
  }
}

/** The daily scan's warnings; a failure here leaves the other risk signals running. */
async function warningsOrNone(deps: AutomationRunDeps, since: PlainDate): Promise<NonNullable<RiskSignalInputs["warnings"]>> {
  try {
    return (await deps.scanWarnings?.(since)) ?? [];
  } catch (error) {
    console.error("Scan warnings for alerts failed", error instanceof Error ? error.message : error);
    return [];
  }
}

/** Material news at companies linked to a followed one; a failure here leaves the other risk signals running. */
async function linkedEvents(deps: AutomationRunDeps, runDate: PlainDate, scoped: (id: string) => boolean): Promise<LinkedEvent[]> {
  if (!deps.linkedCompanies) return [];
  try {
    const links = (await deps.linkedCompanies()).filter((l) => scoped(l.securityId));
    if (links.length === 0) return [];
    const relatedIds = [...new Set(links.map((l) => l.relatedId))];
    const events = (await deps.events.between(addDays(runDate, -SHORTS_LOOKBACK_DAYS), runDate, relatedIds)).filter((e) => e.materiality === "material");
    const out: LinkedEvent[] = [];
    for (const e of events) {
      const named = new Set(e.securities.map((s) => s.id));
      for (const l of links) {
        if (!named.has(l.relatedId) || named.has(l.securityId)) continue;
        out.push({ eventId: e.id, securityId: l.securityId, relatedLabel: l.relatedLabel, via: l.via, title: readableTitle(e), occurredOn: e.occurredOn, source: saidBy(e), url: e.url });
      }
    }
    return out;
  } catch (error) {
    console.error("Linked-company news failed", error instanceof Error ? error.message : error);
    return [];
  }
}

/** Sets each new alert's level (D-041) from its kind, materiality, event and whether the security is held. */
async function withLevels(deps: AutomationRunDeps, kind: AutomationRow["kind"], alerts: readonly NewAlert[], runDate: PlainDate): Promise<NewAlert[]> {
  let held: ReadonlySet<string> = new Set<string>();
  try {
    if (deps.heldSecurities) held = await deps.heldSecurities(runDate);
  } catch (error) {
    // Levels fall back to "not held" (never louder); the alerts themselves still count.
    console.error("Holdings for alert levels failed", error instanceof Error ? error.message : error);
  }
  return alerts.map((a) => {
    if (a.level) return a;
    const f = a.figures as { kind?: unknown; category?: unknown; signal?: unknown };
    const event = (kind === "events" || f.signal === "big_news") && typeof f.kind === "string" ? { kind: f.kind, category: typeof f.category === "string" ? f.category : "other" } : null;
    return { ...a, level: alertLevel({ kind, materiality: a.materiality, held: a.securityId !== null && held.has(a.securityId), event, signal: typeof f.signal === "string" ? f.signal : null }) };
  });
}

async function notifySafely(deps: AutomationRunDeps, alerts: readonly AlertRow[]): Promise<void> {
  if (!deps.notify || alerts.length === 0) return;
  try {
    await deps.notify(alerts);
  } catch (error) {
    console.error("Alert notification failed", error instanceof Error ? error.message : error);
  }
}
