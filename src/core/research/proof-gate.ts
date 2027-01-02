/**
 * The proof-of-value gate (D-032, thresholds D-037 superseding D-033, ROADMAP
 * §2a): whether Orion has earned its first paid step. Measures 1 to 4 are
 * counted from Orion's data; measure 5 (review time) is ollie's judgement at
 * the end. Measure 3 (alerts) is measured only once Orion has raised an
 * event-driven alert; until then it is shown as not measured and does not
 * hold the gate shut, because price alerts do not show what Orion adds.
 */

import type { RiskSignal } from "@/core/automations/risk-signals";

export const PROOF_GATE = {
  start: "2026-12-19",
  end: "2027-03-19",
  /** Share of buy and sell decisions that must have a thesis. */
  thesisShare: 1,
  /** Companies with published research, a valuation and a published bear case. */
  companiesWithResearchAndValuation: 5,
  /** Share of rated event-driven alerts that must be rated worth reading... */
  worthReadingShare: 0.5,
  /** ...counted only once this many are rated. */
  minimumRatings: 10,
  decisionsChangedByOrion: 1,
} as const;

/** Automation kinds that react to news or events rather than to prices; only their alerts count for measure 3. */
export const EVENT_ALERT_KINDS = ["events", "announcements", "thesis_broken"] as const;

/**
 * Early warnings (`risk_signals`) mix news with housekeeping. Only the ones raised by a filing or a news item
 * count for measure 3 (D-067), not reviews falling due, policy limits, results dates or short positions.
 */
export const EVENT_RISK_SIGNALS = ["filing_red_flag", "insider_selling", "quiet_release", "linked_news", "big_news"] as const satisfies readonly RiskSignal[];

export interface ProofGateInputs {
  /** Buy and sell decisions made in the period. */
  readonly tradeDecisions: number;
  readonly tradeDecisionsWithThesis: number;
  /** Companies with published research, at least one valuation version and a published bear case. */
  readonly companiesWithResearchAndValuation: number;
  /** Event-driven alerts raised in the period (any rating or none). */
  readonly eventAlerts: number;
  /** Ratings below count event-driven alerts only. */
  readonly alertsRatedWorthReading: number;
  readonly alertsRatedNotUseful: number;
  readonly decisionsChangedByOrion: number;
}

export type MeasureStatus = "met" | "not_yet" | "not_measured";

export interface ProofMeasure {
  readonly number: 1 | 2 | 3 | 4;
  readonly title: string;
  readonly target: string;
  readonly progress: string;
  readonly status: MeasureStatus;
}

export interface ProofGate {
  readonly start: string;
  readonly end: string;
  readonly daysLeft: number;
  readonly measures: readonly ProofMeasure[];
  /** True when measures 1, 2 and 4 are met, and measure 3 is met or not yet measured. */
  readonly open: boolean;
}

const percent = (part: number, whole: number) => `${Math.round((part / whole) * 100)}%`;

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function evaluateProofGate(inputs: ProofGateInputs, today: string): ProofGate {
  const g = PROOF_GATE;
  const ratings = inputs.alertsRatedWorthReading + inputs.alertsRatedNotUseful;
  const measures: ProofMeasure[] = [
    {
      number: 1,
      title: "Buys and sells with your reasons written down",
      target: "Every one, and at least one buy or sell",
      progress: inputs.tradeDecisions === 0 ? "No buys or sells recorded yet" : `${inputs.tradeDecisionsWithThesis} of ${inputs.tradeDecisions}`,
      status: inputs.tradeDecisions > 0 && inputs.tradeDecisionsWithThesis >= inputs.tradeDecisions * g.thesisShare ? "met" : "not_yet",
    },
    {
      number: 2,
      title: "Companies with accepted research, a valuation and a case against",
      target: `At least ${g.companiesWithResearchAndValuation}`,
      progress: `${inputs.companiesWithResearchAndValuation} of ${g.companiesWithResearchAndValuation}`,
      status: inputs.companiesWithResearchAndValuation >= g.companiesWithResearchAndValuation ? "met" : "not_yet",
    },
    {
      number: 3,
      title: "Event alerts worth reading",
      target: `At least half of rated event alerts (news, announcements, reasons that failed), from at least ${g.minimumRatings} ratings`,
      progress:
        inputs.eventAlerts === 0
          ? "Not measured yet: Orion has raised no event alerts, so price alerts are not counted"
          : ratings === 0
          ? "No event alerts rated yet"
          : `${inputs.alertsRatedWorthReading} of ${ratings} rated worth reading (${percent(inputs.alertsRatedWorthReading, ratings)})${ratings < g.minimumRatings ? `; ${g.minimumRatings - ratings} more needed before this counts` : ""}`,
      status: inputs.eventAlerts === 0 ? "not_measured" : ratings >= g.minimumRatings && inputs.alertsRatedWorthReading >= ratings * g.worthReadingShare ? "met" : "not_yet",
    },
    {
      number: 4,
      title: "Decisions changed or stopped by something Orion surfaced",
      target: `At least ${g.decisionsChangedByOrion}`,
      progress: `${inputs.decisionsChangedByOrion}`,
      status: inputs.decisionsChangedByOrion >= g.decisionsChangedByOrion ? "met" : "not_yet",
    },
  ];
  return {
    start: g.start,
    end: g.end,
    daysLeft: Math.max(0, daysBetween(today, g.end)),
    measures,
    open: measures.every((m) => m.status !== "not_yet"),
  };
}
