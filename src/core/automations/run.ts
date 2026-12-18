import type { AlertRow, AutomationRow, AutomationRunRow, AutomationsRepository, NewAlert } from "@/core/db/repositories/automations";
import type { PricesRepository } from "@/core/db/repositories/prices";
import {
  addDays,
  AlertRuleError,
  evaluateMarginOfSafety,
  evaluatePriceMove,
  evaluatePriceThreshold,
  meetsMateriality,
  newlyFired,
  type AlertRule,
  type CloseObservation,
  type IntrinsicValue,
  type PlainDate,
  type RuleResult,
  type RuleStatus,
} from "@/core/finance";
import { AutomationConfigError, ruleFor } from "./config";
import { summarisePortfolio, type PortfolioSummaryDeps } from "./summary";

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
  readonly intrinsicValue: (securityId: string) => Promise<IntrinsicValue | null>;
  /** Data for the daily portfolio summary. */
  readonly portfolio: PortfolioSummaryDeps;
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
      return `${code} closed ${rule.direction} ${rule.currency} ${rule.level.toFixed()}`;
    case "price_move": {
      const change = result.figures.change ?? "0";
      return `${code} moved ${change.startsWith("-") ? "down" : "up"} more than ${rule.threshold.times(100).toFixed()}%`;
    }
    case "margin_of_safety":
      return `${code} is ${rule.minMargin.times(100).toFixed()}% or more below your intrinsic value`;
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
      const value = await deps.intrinsicValue(id);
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

  try {
    if (automation.kind === "portfolio_summary") {
      if (!automation.accountId) throw new AutomationConfigError("Choose the account to summarise");
      const outcome = await summarisePortfolio(deps.portfolio, automation.accountId, options.runDate);
      const alerts: NewAlert[] =
        outcome.alert && meetsMateriality(outcome.alert.materiality, automation.minMateriality)
          ? [{ ...outcome.alert, dedupeKey: `${automation.id}:summary:${options.runDate}` }]
          : [];
      const finished = await deps.automations.finishRun(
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
    const parts = [`Checked ${plural(ids.length, "security", "securities")}`, `${counts.fired} met the rule`, `${plural(alerts.length, "new alert")}`];
    if (counts.noData > 0) parts.push(`${counts.noData} without enough data`);
    if (counts.errors > 0) parts.push(`${plural(counts.errors, "error")}`);
    const finished = await deps.automations.finishRun(
      run.id,
      { status: "succeeded", results, summary: `${parts.join(", ")}.`, alerts },
      now(),
    );
    await notifySafely(deps, finished.alerts);
    return { status: "succeeded", run: finished.run, alertsRaised: finished.alerts.length };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const finished = await deps.automations.finishRun(run.id, { status: "failed", error: message, summary: "Run failed." }, now());
    return { status: "failed", run: finished.run, alertsRaised: 0 };
  }
}

async function notifySafely(deps: AutomationRunDeps, alerts: readonly AlertRow[]): Promise<void> {
  if (!deps.notify || alerts.length === 0) return;
  try {
    await deps.notify(alerts);
  } catch (error) {
    console.error("Alert notification failed", error instanceof Error ? error.message : error);
  }
}
