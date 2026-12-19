import { daysBetween, type PlainDate } from "../dates";
import { Rounding, toDecimal, type Decimal } from "../decimal";
import { scoreFromAnchors, ScoringError, validateAnchors } from "./scale";
import { RUBRIC_SCORES, type ConfidenceGrade, type PillarResult, type ScoreInputs, type ScoreResult, type ScoreTemplate, type SubFactor, type SubFactorInput, type SubFactorResult } from "./types";

/** Score used for missing data: the midpoint, so being unknown is neither rewarded nor punished in the total. */
export const MISSING_SCORE = 5;
/** Range of a missing sub-factor: it could plausibly be anywhere from 2.5 to 7.5. */
export const MISSING_SPREAD = 2.5;
/** Range of a judged (rubric) sub-factor: half a rubric step either way. */
export const RUBRIC_SPREAD = 1.25;
/** Evidence older than this many days counts as stale: it scores, but backs only half its weight in coverage. */
export const STALE_AFTER_DAYS = 550;

/** Coverage thresholds for the confidence grade. Below C's threshold the grade is D and no total is shown. */
export const GRADE_THRESHOLDS: Readonly<Record<Exclude<ConfidenceGrade, "D">, string>> = { A: "0.9", B: "0.75", C: "0.5" };

/** Throws if pillar weights do not add to exactly 100, a key repeats, or an anchor set is invalid. */
export function validateTemplate(template: ScoreTemplate): void {
  const total = template.pillars.reduce((s, p) => s + p.weight, 0);
  if (total !== 100) throw new ScoringError(`${template.id} v${template.version}: pillar weights add to ${total}, not 100.`);
  const keys = new Set<string>();
  for (const p of template.pillars) {
    if (p.weight <= 0) throw new ScoringError(`${template.id}: pillar ${p.key} has no weight.`);
    if (p.subFactors.length === 0) throw new ScoringError(`${template.id}: pillar ${p.key} has no sub-factors.`);
    for (const f of p.subFactors) {
      if (keys.has(f.key)) throw new ScoringError(`${template.id}: sub-factor key ${f.key} is used twice.`);
      keys.add(f.key);
      if ((f.share ?? 1) <= 0) throw new ScoringError(`${template.id}: sub-factor ${f.key} has no share.`);
      if (f.kind === "metric") validateAnchors(f.anchors, `${template.id}.${f.key}`);
    }
  }
}

function gradeFor(coverage: Decimal): ConfidenceGrade {
  if (coverage.greaterThanOrEqualTo(GRADE_THRESHOLDS.A)) return "A";
  if (coverage.greaterThanOrEqualTo(GRADE_THRESHOLDS.B)) return "B";
  if (coverage.greaterThanOrEqualTo(GRADE_THRESHOLDS.C)) return "C";
  return "D";
}

const clamp10 = (d: Decimal) => (d.lessThan(0) ? toDecimal(0) : d.greaterThan(10) ? toDecimal(10) : d);

function scoreSubFactor(factor: SubFactor, input: SubFactorInput | undefined, asOf: PlainDate): { status: SubFactorResult["status"]; score: Decimal; low: Decimal; high: Decimal; backing: Decimal } {
  if (!input) return { status: "missing", score: toDecimal(String(MISSING_SCORE)), low: toDecimal(String(MISSING_SCORE - MISSING_SPREAD)), high: toDecimal(String(MISSING_SCORE + MISSING_SPREAD)), backing: toDecimal(0) };
  if (input.kind !== factor.kind) throw new ScoringError(`${factor.key}: expected a ${factor.kind} input, got ${input.kind}.`);
  const age = daysBetween(input.evidence.asOf, asOf);
  if (age < 0) throw new ScoringError(`${factor.key}: evidence dated ${input.evidence.asOf} is after the score date ${asOf} (look-ahead).`);
  const stale = age > STALE_AFTER_DAYS;
  const backing = toDecimal(stale ? "0.5" : 1);
  if (input.kind === "rubric") {
    if (!RUBRIC_SCORES.includes(input.score)) throw new ScoringError(`${factor.key}: rubric score must be 0, 2.5, 5, 7.5 or 10.`);
    const s = toDecimal(String(input.score));
    return { status: stale ? "stale" : "judged", score: s, low: clamp10(s.minus(String(RUBRIC_SPREAD))), high: clamp10(s.plus(String(RUBRIC_SPREAD))), backing };
  }
  if (factor.kind !== "metric") throw new ScoringError(`${factor.key}: not a metric.`);
  const s = scoreFromAnchors(input.value, factor.anchors);
  return { status: stale ? "stale" : "measured", score: s, low: s, high: s, backing };
}

/**
 * Score one company against a template on a date. Pure and deterministic.
 * Evidence dated after `asOf` is refused, so a past score cannot use later facts.
 */
export function computeScore(template: ScoreTemplate, inputs: ScoreInputs, asOf: PlainDate): ScoreResult {
  validateTemplate(template);
  const known = new Set(template.pillars.flatMap((p) => p.subFactors.map((f) => f.key)));
  for (const key of Object.keys(inputs)) if (inputs[key] && !known.has(key)) throw new ScoringError(`${template.id}: unknown sub-factor ${key}.`);

  let total = toDecimal(0);
  let low = toDecimal(0);
  let high = toDecimal(0);
  let backed = toDecimal(0);
  const missing: string[] = [];
  const pillars: PillarResult[] = template.pillars.map((pillar) => {
    const shareSum = pillar.subFactors.reduce((s, f) => s + (f.share ?? 1), 0);
    let pillarPoints = toDecimal(0);
    const subFactors: SubFactorResult[] = pillar.subFactors.map((factor) => {
      const input = inputs[factor.key];
      const r = scoreSubFactor(factor, input, asOf);
      if (r.status === "missing") missing.push(factor.key);
      const maxPoints = toDecimal(String(pillar.weight)).times(String(factor.share ?? 1)).dividedBy(String(shareSum));
      const points = maxPoints.times(r.score).dividedBy(10);
      pillarPoints = pillarPoints.plus(points);
      low = low.plus(maxPoints.times(r.low).dividedBy(10));
      high = high.plus(maxPoints.times(r.high).dividedBy(10));
      backed = backed.plus(maxPoints.times(r.backing));
      return { key: factor.key, label: factor.label, status: r.status, score: r.score, low: r.low, high: r.high, points, maxPoints, ...(input ? { input } : {}) };
    });
    total = total.plus(pillarPoints);
    return { key: pillar.key, label: pillar.label, weight: pillar.weight, score: pillarPoints.times(10).dividedBy(String(pillar.weight)), points: pillarPoints, subFactors };
  });

  const coverage = backed.dividedBy(100);
  const grade = gradeFor(coverage);
  const round1 = (d: Decimal) => d.toDecimalPlaces(1, Rounding.halfUp);
  const byScore = [...pillars].sort((a, b) => b.score.comparedTo(a.score) || a.key.localeCompare(b.key));
  return {
    templateId: template.id,
    templateVersion: template.version,
    kind: template.kind,
    asOf,
    total: grade === "D" ? null : round1(total),
    rawTotal: round1(total),
    low: round1(low),
    high: round1(high),
    grade,
    coverage: coverage.toDecimalPlaces(4, Rounding.halfUp),
    pillars,
    strongest: byScore[0]!.key,
    weakest: byScore.at(-1)!.key,
    missing,
  };
}

export interface ScoreMover {
  readonly key: string;
  readonly label: string;
  /** Change in the total if this sub-factor went to 10 (positive) or to 0 (negative). */
  readonly up: Decimal;
  readonly down: Decimal;
}

/** The sub-factors whose change would move the total most: the larger of the gain to 10 and the loss to 0, largest first (ties by key). */
export function scoreMovers(result: ScoreResult, limit = 3): ScoreMover[] {
  const movers = result.pillars.flatMap((p) =>
    p.subFactors.map((f) => ({
      key: f.key,
      label: f.label,
      up: f.maxPoints.minus(f.points).toDecimalPlaces(1, Rounding.halfUp),
      down: f.points.negated().toDecimalPlaces(1, Rounding.halfUp),
    })),
  );
  const swing = (m: ScoreMover) => (m.up.greaterThan(m.down.abs()) ? m.up : m.down.abs());
  return movers.sort((a, b) => swing(b).comparedTo(swing(a)) || a.key.localeCompare(b.key)).slice(0, limit);
}
