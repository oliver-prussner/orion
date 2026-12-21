import {
  computeScore,
  mergeStatements,
  plainDate,
  qualityMetricInputs,
  QUALITY_BANK_V1,
  QUALITY_BIOTECH_V1,
  QUALITY_EXPLORER_V1,
  QUALITY_PRODUCER_V1,
  QUALITY_REIT_V1,
  QUALITY_STANDARD_V1,
  RUBRIC_SCORES,
  toDecimal,
  type Decimal,
  type PlainDate,
  type RubricScore,
  type ScoreInputs,
  type ScoreResult,
  type ScoreTemplate,
  type StatementInput,
  type SubFactorInput,
} from "@/core/finance";

/**
 * Builds a quality score (D-041) from stored annual statements plus ollie's
 * judgements. Metrics the statements can give are computed; the rest of the
 * metric sub-factors and every rubric sub-factor come from the form, each with a
 * reason or source. Pure apart from the inputs passed in.
 */

export const QUALITY_TEMPLATES: readonly ScoreTemplate[] = [QUALITY_STANDARD_V1, QUALITY_EXPLORER_V1, QUALITY_PRODUCER_V1, QUALITY_BIOTECH_V1, QUALITY_BANK_V1, QUALITY_REIT_V1];

const templateKeys = (t: ScoreTemplate) => new Set(t.pillars.flatMap((p) => p.subFactors.map((f) => f.key)));

/** Plain description of a template for the client form (no decimals). */
export interface TemplateField {
  readonly key: string;
  readonly label: string;
  readonly pillar: string;
  readonly kind: "metric" | "rubric";
  readonly unit?: string;
  readonly levels?: readonly string[];
  /** Where Orion fills it from (shown instead of an input), or null when the form asks for it. */
  readonly automatic: string | null;
}

export interface TemplateDescription {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  readonly fields: readonly TemplateField[];
}

/** Keys qualityMetricInputs can fill, in any template that uses them (each template sets its own anchors). */
export const STATEMENT_METRICS = new Set(["roic_5y", "roic_stability", "net_debt_to_ebitda", "interest_cover", "current_ratio", "cash_conversion", "share_growth_3y", "revenue_cagr_5y", "eps_cagr_5y", "fcf_ps_cagr_5y"]);

export function describeTemplate(t: ScoreTemplate, automatic: (key: string) => string | null = (key) => (t.kind === "quality" && STATEMENT_METRICS.has(key) ? "from stored statements" : null)): TemplateDescription {
  return {
    id: t.id,
    version: t.version,
    label: t.label,
    fields: t.pillars.flatMap((p) =>
      p.subFactors.map((f) => ({
        key: f.key,
        label: f.label,
        pillar: p.label,
        kind: f.kind,
        unit: f.kind === "metric" ? f.unit : undefined,
        levels: f.kind === "rubric" ? [...f.levels] : undefined,
        automatic: automatic(f.key),
      })),
    ),
  };
}

export interface Judgement {
  readonly score: number;
  readonly reason: string;
}

export interface ManualMetric {
  readonly value: string;
  readonly source: string;
  readonly category: number;
}

export interface QualityScoreInput {
  readonly template: ScoreTemplate;
  readonly statements: readonly (StatementInput & { retrievedAt: Date })[];
  readonly judgements: Readonly<Record<string, Judgement>>;
  readonly metrics: Readonly<Record<string, ManualMetric>>;
  readonly today: PlainDate;
}

export interface QualityScore {
  readonly result: ScoreResult;
  readonly inputs: ScoreInputs;
  /** Why a statement metric was left out, by key. */
  readonly gaps: Readonly<Record<string, string>>;
}

export class QualityScoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QualityScoreError";
  }
}

const isRubricScore = (n: number): n is RubricScore => (RUBRIC_SCORES as readonly number[]).includes(n);

export function buildQualityScore({ template, statements, judgements, metrics, today }: QualityScoreInput): QualityScore {
  const inputs: Record<string, SubFactorInput> = {};
  let gaps: Record<string, string> = {};

  const keys = templateKeys(template);
  if ([...STATEMENT_METRICS].some((k) => keys.has(k))) {
    const annual = statements.filter((s) => s.periodLength === "annual");
    // A period is known from the day its figures were first stored in Orion.
    const known = new Map<string, PlainDate>();
    for (const s of annual) {
      const day = plainDate(s.retrievedAt.toISOString().slice(0, 10));
      const prev = known.get(s.periodEnd);
      if (!prev || day < prev) known.set(s.periodEnd, day);
    }
    const computed = qualityMetricInputs(mergeStatements(annual), { knownAt: (end) => known.get(end) ?? today, category: 2, source: "Stored annual statements" });
    // Only the factors this template scores; the rest would be unknown to it.
    for (const [k, v] of Object.entries(computed.inputs)) if (keys.has(k)) inputs[k] = v;
    gaps = Object.fromEntries(Object.entries(computed.gaps).filter(([k]) => k === "all" || keys.has(k)));
  }
  addFormInputs(template, inputs, judgements, metrics, today, "comes from the stored statements");
  return { result: computeScore(template, inputs, today), inputs, gaps };
}

/**
 * Adds ollie's judgements and hand-entered figures to inputs Orion measured,
 * checking each against the template. `measuredWhy` finishes the sentence
 * refusing a figure for a factor Orion already measured.
 */
export function addFormInputs(
  template: ScoreTemplate,
  inputs: Record<string, SubFactorInput>,
  judgements: Readonly<Record<string, Judgement>>,
  metrics: Readonly<Record<string, ManualMetric>>,
  today: PlainDate,
  measuredWhy: string,
): void {
  const fields = new Map(template.pillars.flatMap((p) => p.subFactors.map((f) => [f.key, f] as const)));
  for (const [key, j] of Object.entries(judgements)) {
    const f = fields.get(key);
    if (!f || f.kind !== "rubric") throw new QualityScoreError(`${key} is not a judgement in ${template.label}.`);
    if (!isRubricScore(j.score)) throw new QualityScoreError(`${f.label}: choose one of the five levels.`);
    if (!j.reason.trim()) throw new QualityScoreError(`${f.label}: give a reason.`);
    inputs[key] = { kind: "rubric", score: j.score, reason: j.reason.trim(), evidence: { asOf: today, category: 7, source: "ollie's judgement" } };
  }
  for (const [key, m] of Object.entries(metrics)) {
    const f = fields.get(key);
    if (!f || f.kind !== "metric") throw new QualityScoreError(`${key} is not a measured factor in ${template.label}.`);
    if (key in inputs) throw new QualityScoreError(`${f.label} ${measuredWhy}.`);
    if (!/^-?\d+(\.\d+)?$/.test(m.value.trim())) throw new QualityScoreError(`${f.label}: enter a number (${f.unit}).`);
    if (!m.source.trim()) throw new QualityScoreError(`${f.label}: say where the figure comes from.`);
    if (!Number.isInteger(m.category) || m.category < 1 || m.category > 8) throw new QualityScoreError(`${f.label}: choose an evidence category.`);
    inputs[key] = { kind: "metric", value: toDecimal(m.value.trim()), evidence: { asOf: today, category: m.category, source: m.source.trim() } };
  }
}

export interface TemplateSuggestion {
  readonly templateId: string;
  /** Plain reason, e.g. "Sector Real Estate". */
  readonly why: string;
}

/**
 * The quality template that most likely fits a company, from its sector and
 * whether it reports revenue yet. A suggestion only: the form lets ollie pick
 * another (an insurer is in Financials but is not a bank; a medtech with sales
 * fits the standard template). Null when the sector is unknown.
 */
export function suggestQualityTemplate(sector: string | null, latestRevenue: Decimal | null): TemplateSuggestion | null {
  if (!sector) return null;
  const earning = latestRevenue !== null && latestRevenue.greaterThan(0);
  const revenueWords = latestRevenue === null ? "no revenue stored" : earning ? "reports revenue" : "no revenue yet";
  switch (sector) {
    case "Real Estate":
      return { templateId: QUALITY_REIT_V1.id, why: `Sector ${sector}` };
    case "Financials":
      return { templateId: QUALITY_BANK_V1.id, why: `Sector ${sector} (pick standard for an insurer or fund manager)` };
    case "Materials":
    case "Energy":
      return { templateId: earning ? QUALITY_PRODUCER_V1.id : QUALITY_EXPLORER_V1.id, why: `Sector ${sector}, ${revenueWords}` };
    case "Health Care":
      return { templateId: earning ? QUALITY_STANDARD_V1.id : QUALITY_BIOTECH_V1.id, why: `Sector ${sector}, ${revenueWords}` };
    default:
      return { templateId: QUALITY_STANDARD_V1.id, why: `Sector ${sector}` };
  }
}

/** Revenue in the most recent annual income statement, or null when none is stored. */
export function latestAnnualRevenue(statements: readonly StatementInput[]): Decimal | null {
  const income = statements.filter((s) => s.type === "income" && s.periodLength === "annual").sort((a, b) => (a.periodEnd < b.periodEnd ? 1 : -1));
  for (const s of income) {
    const line = s.lineItems.find((l) => l.code === "revenue");
    if (line) return line.value;
  }
  return null;
}
