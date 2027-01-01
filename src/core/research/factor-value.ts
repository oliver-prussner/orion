import { SCORE_TEMPLATES, toDecimal, type ScoreTemplate } from "@/core/finance";
import { QUALITY_TEMPLATES } from "./score-templates";

/** Each measured factor's unit by key. A key means the same measure in every template and version. */
const UNITS = new Map(
  [...SCORE_TEMPLATES, ...QUALITY_TEMPLATES].flatMap((t: ScoreTemplate) => t.pillars.flatMap((p) => p.subFactors.flatMap((f) => (f.kind === "metric" ? [[f.key, f.unit] as const] : [])))),
);

const minus = (figure: string) => figure.replace(/^-/, "\u2212");

/**
 * A stored score figure as people read it: 0.2817 of a "fraction a year" is
 * "28.2% a year" and 13.6186 "times" is "13.6 times". Display only; the stored
 * value keeps every digit.
 */
export function factorValue(key: string, value: string): string {
  if (!/^-?\d+(\.\d+)?$/.test(value)) return value;
  const amount = toDecimal(value);
  const unit = UNITS.get(key) ?? "";
  if (unit.startsWith("fraction")) return `${minus(amount.times(100).toFixed(1))}%${unit === "fraction a year" ? " a year" : ""}`;
  // A ratio near its anchors (0.97 of the average price) needs the second place; a large one does not.
  const figure = minus(amount.toDecimalPlaces(amount.abs().lessThan(10) ? 2 : 1).toString());
  if (unit.startsWith("times")) return `${figure} times`;
  if (unit === "quarters" || unit === "years") return `${figure} ${unit}`;
  return figure;
}
