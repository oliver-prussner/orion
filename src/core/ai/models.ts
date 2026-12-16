import { toDecimal, type Decimal } from "@/core/finance";

/**
 * Claude models Orion may use and their list prices in US dollars per million
 * tokens, for cost estimates and budget caps only. Prices as published by
 * Anthropic on 2026-11-03 (Claude API first-party rates); check them again before
 * turning on API spend. Cache writes cost 1.25x input (5-minute cache); the Batch
 * API halves every price.
 */
export interface ModelPricing {
  readonly id: string;
  readonly inputPerMTok: Decimal;
  readonly outputPerMTok: Decimal;
  readonly cacheWritePerMTok: Decimal;
  readonly cacheReadPerMTok: Decimal;
}

const pricing = (id: string, input: string, output: string, cacheRead: string): ModelPricing => ({
  id,
  inputPerMTok: toDecimal(input),
  outputPerMTok: toDecimal(output),
  cacheWritePerMTok: toDecimal(input).times("1.25"),
  cacheReadPerMTok: toDecimal(cacheRead),
});

export const MODELS = {
  /** Default for research and valuation reasoning (ARCHITECTURE §5). */
  opus: pricing("claude-opus-5-5", "4", "20", "0.20"),
  /** Cheap extraction and classification, where measured quality allows. Prices for prompts up to 100K tokens. */
  haiku: pricing("claude-haiku-5-5", "0.10", "0.50", "0.01"),
} as const;

export type ModelKey = keyof typeof MODELS;

export function modelPricing(modelId: string): ModelPricing {
  const found = Object.values(MODELS).find((m) => m.id === modelId);
  if (!found) throw new Error(`No pricing recorded for model ${modelId}; add it to src/core/ai/models.ts`);
  return found;
}
