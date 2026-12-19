import type { Decimal } from "../decimal";
import type { OpportunityVerdict } from "./opportunity";
import type { ScoreInputs, ScoreResult, SubFactorInput } from "./types";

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
