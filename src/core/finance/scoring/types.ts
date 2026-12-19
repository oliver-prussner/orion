import type { Decimal } from "../decimal";
import type { PlainDate } from "../dates";

/**
 * Company quality and opportunity scores (D-041, PRODUCT_SPEC §20).
 *
 * A template has pillars whose weights add to exactly 100. Each pillar has
 * sub-factors scored 0 to 10, either from a measured metric through anchor points
 * (piecewise linear between them, flat beyond the ends) or from an anchored rubric
 * (0, 2.5, 5, 7.5 or 10, each with a written description). Templates are versioned
 * data: a stored score names its template id and version so it can be recomputed.
 */

export type RubricScore = 0 | 2.5 | 5 | 7.5 | 10;
export const RUBRIC_SCORES: readonly RubricScore[] = [0, 2.5, 5, 7.5, 10];

/** One anchor point: a metric value and the 0 to 10 score it earns. */
export interface Anchor {
  readonly at: string;
  readonly score: number;
}

interface SubFactorBase {
  readonly key: string;
  readonly label: string;
  /** Share of the pillar, relative to its siblings. Defaults to 1 (equal shares). */
  readonly share?: number;
}

export interface MetricSubFactor extends SubFactorBase {
  readonly kind: "metric";
  /** What the metric is and its unit, e.g. "net debt / EBITDA, times". */
  readonly unit: string;
  /** At least two anchors, strictly increasing in `at`. */
  readonly anchors: readonly Anchor[];
}

export interface RubricSubFactor extends SubFactorBase {
  readonly kind: "rubric";
  /** Descriptions for scores 0, 2.5, 5, 7.5 and 10, in that order. */
  readonly levels: readonly [string, string, string, string, string];
}

export type SubFactor = MetricSubFactor | RubricSubFactor;

export interface Pillar {
  readonly key: string;
  readonly label: string;
  /** Points out of 100. */
  readonly weight: number;
  /** Why this pillar carries this weight (shown beside the score). */
  readonly why: string;
  readonly subFactors: readonly SubFactor[];
}

export type ScoreKind = "quality" | "opportunity";

export interface ScoreTemplate {
  readonly id: string;
  readonly version: number;
  readonly kind: ScoreKind;
  readonly label: string;
  readonly pillars: readonly Pillar[];
}

/** The evidence behind one input: where it came from and how old it is. */
export interface InputEvidence {
  /** Period or date the figure describes, e.g. "FY2026". */
  readonly period?: string;
  /** Date the figure became known (point in time). */
  readonly asOf: PlainDate;
  /** Evidence category 1 to 8 (PRODUCT_SPEC §3). */
  readonly category: number;
  /** Human-readable source, e.g. "Annual report FY2026, p. 54". */
  readonly source: string;
}

export type SubFactorInput =
  | { readonly kind: "metric"; readonly value: Decimal; readonly evidence: InputEvidence }
  | { readonly kind: "rubric"; readonly score: RubricScore; readonly evidence: InputEvidence; readonly reason: string };

/** Inputs keyed by sub-factor key. A key that is absent is missing data. */
export type ScoreInputs = Readonly<Record<string, SubFactorInput | undefined>>;

export type ConfidenceGrade = "A" | "B" | "C" | "D";

export type SubFactorStatus = "measured" | "judged" | "stale" | "missing";

export interface SubFactorResult {
  readonly key: string;
  readonly label: string;
  readonly status: SubFactorStatus;
  /** 0 to 10 as used in the total (5 when missing). */
  readonly score: Decimal;
  /** Lowest and highest plausible score for the range. */
  readonly low: Decimal;
  readonly high: Decimal;
  /** Points this sub-factor adds to the total. */
  readonly points: Decimal;
  /** Points it could add at most (its share of the pillar weight). */
  readonly maxPoints: Decimal;
  readonly input?: SubFactorInput;
}

export interface PillarResult {
  readonly key: string;
  readonly label: string;
  readonly weight: number;
  /** Average sub-factor score, 0 to 10. */
  readonly score: Decimal;
  readonly points: Decimal;
  readonly subFactors: readonly SubFactorResult[];
}

export interface ScoreResult {
  readonly templateId: string;
  readonly templateVersion: number;
  readonly kind: ScoreKind;
  readonly asOf: PlainDate;
  /** Total out of 100, one decimal place; null when the grade is D (insufficient evidence). */
  readonly total: Decimal | null;
  /** Total before any null-out, kept for the record and for tests. */
  readonly rawTotal: Decimal;
  readonly low: Decimal;
  readonly high: Decimal;
  readonly grade: ConfidenceGrade;
  /** Share of the 100 points backed by current evidence, 0 to 1. */
  readonly coverage: Decimal;
  readonly pillars: readonly PillarResult[];
  readonly strongest: string;
  readonly weakest: string;
  /** Sub-factor keys with no input. */
  readonly missing: readonly string[];
}
