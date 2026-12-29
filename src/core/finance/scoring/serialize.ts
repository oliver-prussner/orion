import { plainDate } from "../dates";
import { toDecimal, type Decimal } from "../decimal";
import type { OpportunityVerdict } from "./opportunity";
import { RUBRIC_SCORES, type ScoreInputs, type ScoreResult, type SubFactorInput } from "./types";

/**
 * JSON-safe copies of score results for storage (score_runs, D-041). Decimals become
 * strings so no precision is lost; the stored copy is what the score page shows and
 * what a later recompute is compared against.
 */

export type StoredInput =
  | { kind: "metric"; value: string; period: string | null; asOf: string; category: number; source: string }
  | { kind: "rubric"; score: number; reason: string; period: string | null; asOf: string; category: number; source: string };

export interface StoredSubFactor {
  key: string;
  label: string;
  status: string;
  score: string;
  low: string;
  high: string;
  points: string;
  maxPoints: string;
}

export interface StoredPillar {
  key: string;
  label: string;
  weight: number;
  score: string;
  points: string;
  subFactors: StoredSubFactor[];
}

export interface StoredVerdict {
  score: string | null;
  capped: boolean;
  action: OpportunityVerdict["action"];
  reasons: string[];
}

const s = (d: Decimal) => d.toString();

export function storeInput(input: SubFactorInput): StoredInput {
  const e = { period: input.evidence.period ?? null, asOf: input.evidence.asOf, category: input.evidence.category, source: input.evidence.source };
  return input.kind === "metric" ? { kind: "metric", value: s(input.value), ...e } : { kind: "rubric", score: input.score, reason: input.reason, ...e };
}

export function storeInputs(inputs: ScoreInputs): Record<string, StoredInput> {
  const out: Record<string, StoredInput> = {};
  for (const [key, input] of Object.entries(inputs)) if (input) out[key] = storeInput(input);
  return out;
}

/** A stored input as the score engine reads it, keeping its original evidence date. */
export function restoreInput(stored: StoredInput): SubFactorInput {
  const evidence = { ...(stored.period === null ? {} : { period: stored.period }), asOf: plainDate(stored.asOf.slice(0, 10)), category: stored.category, source: stored.source };
  if (stored.kind === "metric") return { kind: "metric", value: toDecimal(stored.value), evidence };
  const score = RUBRIC_SCORES.find((r) => r === stored.score);
  if (score === undefined) throw new Error(`Stored judgement has an unknown level: ${stored.score}`);
  return { kind: "rubric", score, reason: stored.reason, evidence };
}

export function storePillars(result: ScoreResult): StoredPillar[] {
  return result.pillars.map((p) => ({
    key: p.key,
    label: p.label,
    weight: p.weight,
    score: s(p.score),
    points: s(p.points),
    subFactors: p.subFactors.map((f) => ({ key: f.key, label: f.label, status: f.status, score: s(f.score), low: s(f.low), high: s(f.high), points: s(f.points), maxPoints: s(f.maxPoints) })),
  }));
}

export function storeVerdict(v: OpportunityVerdict): StoredVerdict {
  return { score: v.score ? s(v.score) : null, capped: v.capped, action: v.action, reasons: [...v.reasons] };
}
