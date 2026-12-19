import { z } from "zod";
import { RATIO_DEFINITIONS, type RatioMeasure } from "@/core/finance";

/**
 * Structured theses (issue #191): pillars, indicators and kill criteria stored
 * with each thesis version. Shared by the Research module (editing, manual
 * checks) and the daily evaluation job.
 */

/** Metrics an indicator can watch: the standard ratios from stored annual statements, the latest close, and the latest recorded short position (events). */
export interface ThesisMetric {
  readonly code: string;
  readonly label: string;
  /** "ratio" thresholds are fractions (0.15 = 15%) and shown as percentages; "percent" values are already percentages (12.5 = 12.5%). */
  readonly measure: RatioMeasure | "price" | "percent";
}

export const THESIS_METRICS: readonly ThesisMetric[] = [
  ...RATIO_DEFINITIONS.map((r) => ({ code: r.code, label: r.label, measure: r.measure })),
  { code: "price", label: "Share price (latest close)", measure: "price" },
  { code: "short_interest", label: "Short position, % of shares (ASX, from ASIC)", measure: "percent" },
];

export const thesisMetric = (code: string): ThesisMetric | undefined => THESIS_METRICS.find((m) => m.code === code);

const DECIMAL = /^-?\d+(\.\d+)?$/;

const label = z.string().trim().min(1).max(200);

export const IndicatorSchema = z.discriminatedUnion("kind", [
  z.object({
    key: z.string().regex(/^p\d+i\d+$/),
    kind: z.literal("metric"),
    label,
    metric: z.string().refine((c) => thesisMetric(c) !== undefined, "Unknown metric."),
    comparator: z.enum(["at_least", "at_most"]),
    /** In the metric's own unit (fractions for ratios). */
    threshold: z.string().regex(DECIMAL),
  }),
  z.object({ key: z.string().regex(/^p\d+i\d+$/), kind: z.literal("manual"), label }),
]);
export type ThesisIndicator = z.infer<typeof IndicatorSchema>;

export const PillarSchema = z.object({
  title: label,
  /** What would make ollie give up this pillar. */
  killCriteria: z.string().trim().min(1).max(2000),
  indicators: z.array(IndicatorSchema).max(5),
});
export type ThesisPillar = z.infer<typeof PillarSchema>;

export const PillarsSchema = z.array(PillarSchema).max(6);

/** Reads stored pillars; an old thesis without structure has none. */
export function readPillars(value: unknown): ThesisPillar[] {
  if (value === null || value === undefined) return [];
  return PillarsSchema.parse(value);
}
