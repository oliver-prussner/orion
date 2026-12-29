import {
  OPPORTUNITY_CURRENT,
  QUALITY_BANK_V1,
  QUALITY_BIOTECH_V1,
  QUALITY_EXPLORER_V1,
  QUALITY_PRODUCER_V1,
  QUALITY_REIT_V1,
  QUALITY_STANDARD_V1,
  RUBRIC_SCORES,
  toDecimal,
  type ScoreKind,
  type ScoreTemplate,
  type PlainDate,
} from "@/core/finance";
import { OPPORTUNITY_MEASURED_KEYS } from "./opportunity-inputs";

/** The quality templates a score can use (D-041), in the order the form lists them. */
export const QUALITY_TEMPLATES: readonly ScoreTemplate[] = [QUALITY_STANDARD_V1, QUALITY_EXPLORER_V1, QUALITY_PRODUCER_V1, QUALITY_BIOTECH_V1, QUALITY_BANK_V1, QUALITY_REIT_V1];

/** Keys qualityMetricInputs can fill from stored statements, in any template that uses them. */
export const STATEMENT_METRICS: ReadonlySet<string> = new Set([
  "roic_5y",
  "roic_stability",
  "net_debt_to_ebitda",
  "interest_cover",
  "current_ratio",
  "cash_conversion",
  "share_growth_3y",
  "revenue_cagr_5y",
  "eps_cagr_5y",
  "fcf_ps_cagr_5y",
]);

/**
 * Statement figures a person or Claude may give when the stored accounts do not (D-075). A company without debt
 * often leaves its borrowing and interest lines out of its SEC data, so only its report can say there are none.
 * The stored accounts win whenever they have the figure.
 */
export const GIVEN_WHEN_UNREPORTED: ReadonlySet<string> = new Set(["net_debt_to_ebitda", "interest_cover"]);

export function scoreTemplate(kind: ScoreKind, templateId: string): ScoreTemplate | null {
  if (kind === "opportunity") return templateId === OPPORTUNITY_CURRENT.id ? OPPORTUNITY_CURRENT : null;
  return QUALITY_TEMPLATES.find((t) => t.id === templateId) ?? null;
}

/** Sub-factors Orion fills itself, so a proposal must leave them out. */
export function automaticKeys(kind: ScoreKind): ReadonlySet<string> {
  return kind === "opportunity" ? OPPORTUNITY_MEASURED_KEYS : STATEMENT_METRICS;
}

/** A proposed judgement for one rubric sub-factor. */
export interface ProposedJudgement {
  readonly score: number;
  readonly reason: string;
}

/** A proposed value for one metric sub-factor Orion cannot measure itself. */
export interface ProposedMetric {
  readonly value: string;
  readonly source: string;
  /** Evidence category (PRODUCT_SPEC §3): 2 company-reported, 3 guidance, 4 consensus, 5 external research, 7 inference. */
  readonly category: number;
}

/** A factor that was looked for and has no source to cite, and the day of the search (D-141). */
export interface NotFound {
  readonly reason: string;
  readonly on: PlainDate;
}

export interface ScoreProposal {
  readonly kind: ScoreKind;
  readonly templateId: string;
  readonly judgements: Readonly<Record<string, ProposedJudgement>>;
  readonly metrics: Readonly<Record<string, ProposedMetric>>;
  readonly notFound?: Readonly<Record<string, NotFound>>;
}

export const PROPOSAL_CATEGORIES: readonly number[] = [2, 3, 4, 5, 7];
const MAX_REASON = 500;
const MAX_SOURCE = 300;
const MAX_NOT_FOUND = 300;

/**
 * Problems with a proposed score (empty when it is usable): the template must
 * exist for the kind, every key must belong to it with the right kind, rubric
 * scores must be one of 0, 2.5, 5, 7.5, 10 with a reason, metrics must be plain
 * decimals with a source and an allowed evidence category, and nothing Orion
 * measures itself may be given, except GIVEN_WHEN_UNREPORTED. The same limits as the score form.
 */
export function scoreProposalProblems(p: ScoreProposal): string[] {
  const template = scoreTemplate(p.kind, p.templateId);
  if (!template) return [`"${p.templateId}" is not a ${p.kind} template.`];
  const factors = new Map(template.pillars.flatMap((pl) => pl.subFactors.map((f) => [f.key, f] as const)));
  const automatic = automaticKeys(p.kind);
  const problems: string[] = [];
  for (const [key, j] of Object.entries(p.judgements)) {
    const f = factors.get(key);
    if (!f) problems.push(`${key}: not a sub-factor of ${template.id}.`);
    else if (f.kind !== "rubric") problems.push(`${key}: a measured figure, give it under metrics.`);
    else if (!(RUBRIC_SCORES as readonly number[]).includes(j.score)) problems.push(`${key}: score must be 0, 2.5, 5, 7.5 or 10.`);
    else if (j.reason.trim() === "" || j.reason.length > MAX_REASON) problems.push(`${key}: give a reason of at most ${MAX_REASON} characters.`);
  }
  for (const [key, m] of Object.entries(p.metrics)) {
    const f = factors.get(key);
    if (!f) problems.push(`${key}: not a sub-factor of ${template.id}.`);
    else if (f.kind !== "metric") problems.push(`${key}: a judgement, give it under judgements.`);
    else if (automatic.has(key) && !GIVEN_WHEN_UNREPORTED.has(key)) problems.push(`${key}: Orion works this out itself; leave it out.`);
    else if (!/^-?\d+(\.\d+)?$/.test(m.value.trim()) || !toDecimal(m.value.trim()).isFinite()) problems.push(`${key}: value must be a plain decimal such as 0.12.`);
    else if (m.source.trim() === "" || m.source.length > MAX_SOURCE) problems.push(`${key}: give a source of at most ${MAX_SOURCE} characters.`);
    else if (!PROPOSAL_CATEGORIES.includes(m.category)) problems.push(`${key}: evidence category must be one of ${PROPOSAL_CATEGORIES.join(", ")}.`);
  }
  for (const [key, n] of Object.entries(p.notFound ?? {})) {
    if (!factors.has(key)) problems.push(`${key}: not a sub-factor of ${template.id}.`);
    else if (key in p.judgements || key in p.metrics) problems.push(`${key}: given and also marked as not found; keep one.`);
    else if (p.kind === "opportunity" && automatic.has(key)) problems.push(`${key}: Orion works this out itself; leave it out.`);
    else if (n.reason.trim() === "" || n.reason.length > MAX_NOT_FOUND) problems.push(`${key}: say where you looked, in at most ${MAX_NOT_FOUND} characters.`);
  }
  return problems;
}

/** The score form's field values (score.x, reason.x, value.x, source.x, category.x) for a proposal. */
export function proposalFormValues(p: Pick<ScoreProposal, "judgements" | "metrics">): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, j] of Object.entries(p.judgements)) {
    out[`score.${key}`] = String(j.score);
    out[`reason.${key}`] = j.reason;
  }
  for (const [key, m] of Object.entries(p.metrics)) {
    out[`value.${key}`] = m.value.trim();
    out[`source.${key}`] = m.source;
    out[`category.${key}`] = String(m.category);
  }
  return out;
}
