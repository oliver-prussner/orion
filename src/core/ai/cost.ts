import { toDecimal, type Decimal } from "@/core/finance";
import { modelPricing } from "./models";

export interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheWriteTokens?: number;
  readonly cacheReadTokens?: number;
}

const MILLION = toDecimal(1_000_000);

/** Cost in US dollars of a run's token usage, unrounded. */
export function costUsd(modelId: string, usage: TokenUsage, options: { batch?: boolean } = {}): Decimal {
  const p = modelPricing(modelId);
  const total = p.inputPerMTok
    .times(usage.inputTokens)
    .plus(p.outputPerMTok.times(usage.outputTokens))
    .plus(p.cacheWritePerMTok.times(usage.cacheWriteTokens ?? 0))
    .plus(p.cacheReadPerMTok.times(usage.cacheReadTokens ?? 0))
    .dividedBy(MILLION);
  return options.batch ? total.dividedBy(2) : total;
}
