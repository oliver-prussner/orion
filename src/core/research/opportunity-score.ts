import { computeScore, OPPORTUNITY_CURRENT, type OpportunityVerdict, type PlainDate, type ScoreInputs, type ScoreResult, type SubFactorInput } from "@/core/finance";
import { verdictFor, type OpportunityGatesInput } from "@/core/research/opportunity-facts";
import { ONCE_GIVEN_KEYS, OPPORTUNITY_MEASURED_KEYS, type OpportunityFacts } from "@/core/research/opportunity-inputs";
import { addFormInputs, describeTemplate, type Judgement, type ManualMetric, type TemplateDescription } from "@/core/research/quality-score";

export { loadOpportunityFacts } from "@/core/research/opportunity-facts";

/**
 * The opportunity score (D-041): measured sub-factors from Orion's records
 * (opportunityFacts), the rest from ollie's form, then the hard rules
 * (opportunityVerdict) using the latest quality score, the bear case, the
 * thesis and the portfolio-fit judgement.
 */

export const OPPORTUNITY_TEMPLATE = OPPORTUNITY_CURRENT;

export function describeOpportunityTemplate(): TemplateDescription {
  return describeTemplate(OPPORTUNITY_CURRENT, (key) => (OPPORTUNITY_MEASURED_KEYS.has(key) ? "worked out by Orion from its own records" : null));
}

export interface OpportunityScore {
  readonly result: ScoreResult;
  readonly inputs: ScoreInputs;
  readonly verdict: OpportunityVerdict;
  readonly gaps: Readonly<Record<string, string>>;
}

export function buildOpportunityScore(args: {
  facts: OpportunityFacts;
  judgements: Readonly<Record<string, Judgement>>;
  metrics: Readonly<Record<string, ManualMetric>>;
  gates: OpportunityGatesInput;
  today: PlainDate;
}): OpportunityScore {
  const { facts, judgements, metrics, gates, today } = args;
  const inputs: Record<string, SubFactorInput> = { ...facts.inputs };
  const given = Object.fromEntries(Object.entries(metrics).filter(([k]) => !ONCE_GIVEN_KEYS.has(k)));
  addFormInputs(OPPORTUNITY_CURRENT, inputs, judgements, given, today, "is worked out by Orion from its own records");
  const result = computeScore(OPPORTUNITY_CURRENT, inputs, today);
  const verdict = verdictFor(result, inputs, facts, gates);
  return { result, inputs, verdict, gaps: facts.gaps };
}
