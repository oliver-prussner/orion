/**
 * The proof-of-value gate (D-032, thresholds D-033, ROADMAP §2a): whether
 * Orion has earned its first paid step. Measures 1 to 4 are counted from
 * Orion's data; measure 5 (review time) is ollie's judgement at the end.
 */

export const PROOF_GATE = {
  start: "2026-12-19",
  end: "2027-03-19",
  /** Share of buy and sell decisions that must have a thesis. */
  thesisShare: 1,
  companiesWithResearchAndValuation: 10,
  /** Share of rated alerts that must be rated worth reading... */
  worthReadingShare: 0.5,
  /** ...counted only once this many alerts are rated. */
  minimumRatings: 20,
  decisionsChangedByOrion: 1,
} as const;

export interface ProofGateInputs {
  /** Buy and sell decisions made in the period. */
  readonly tradeDecisions: number;
  readonly tradeDecisionsWithThesis: number;
  readonly companiesWithResearchAndValuation: number;
  readonly alertsRatedWorthReading: number;
  readonly alertsRatedNotUseful: number;
  readonly decisionsChangedByOrion: number;
}

export type MeasureStatus = "met" | "not_yet";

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
  /** True when measures 1 to 4 are all met. */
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
      title: "Buys and sells with a written thesis",
      target: "Every one, and at least one buy or sell",
      progress: inputs.tradeDecisions === 0 ? "No buys or sells recorded yet" : `${inputs.tradeDecisionsWithThesis} of ${inputs.tradeDecisions}`,
      status: inputs.tradeDecisions > 0 && inputs.tradeDecisionsWithThesis >= inputs.tradeDecisions * g.thesisShare ? "met" : "not_yet",
    },
    {
      number: 2,
      title: "Companies with published research and a valuation",
      target: `At least ${g.companiesWithResearchAndValuation}`,
      progress: `${inputs.companiesWithResearchAndValuation} of ${g.companiesWithResearchAndValuation}`,
      status: inputs.companiesWithResearchAndValuation >= g.companiesWithResearchAndValuation ? "met" : "not_yet",
    },
    {
      number: 3,
      title: "Alerts worth reading",
      target: `At least half of rated alerts, from at least ${g.minimumRatings} ratings`,
      progress:
        ratings === 0
          ? "No alerts rated yet"
          : `${inputs.alertsRatedWorthReading} of ${ratings} rated worth reading (${percent(inputs.alertsRatedWorthReading, ratings)})${ratings < g.minimumRatings ? `; ${g.minimumRatings - ratings} more needed before this counts` : ""}`,
      status: ratings >= g.minimumRatings && inputs.alertsRatedWorthReading >= ratings * g.worthReadingShare ? "met" : "not_yet",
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
    open: measures.every((m) => m.status === "met"),
  };
}
