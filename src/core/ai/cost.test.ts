import { describe, expect, it } from "vitest";
import { costUsd } from "./cost";
import { MODELS, modelPricing } from "./models";

describe("costUsd", () => {
  // Claude Opus 5.5: $4 input, $20 output per million tokens.
  // 1,000,000 x 4 / 1M + 100,000 x 20 / 1M = 4 + 2 = $6.
  it("prices input and output tokens", () => {
    expect(costUsd("claude-opus-5-5", { inputTokens: 1_000_000, outputTokens: 100_000 }).toFixed()).toBe("6");
  });

  // Cache write 1.25 x $4 = $5/M: 200,000 tokens = $1. Cache read $0.20/M: 1,000,000 = $0.20.
  it("prices cache writes and reads", () => {
    const cost = costUsd("claude-opus-5-5", { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 200_000, cacheReadTokens: 1_000_000 });
    expect(cost.toFixed()).toBe("1.2");
  });

  it("halves the price for batch runs", () => {
    expect(costUsd("claude-opus-5-5", { inputTokens: 1_000_000, outputTokens: 100_000 }, { batch: true }).toFixed()).toBe("3");
  });

  // Claude Haiku 5.5: $0.10 input, $0.50 output. 10,000 in + 2,000 out = 0.001 + 0.001 = $0.002.
  it("prices the cheaper model", () => {
    expect(costUsd("claude-haiku-5-5", { inputTokens: 10_000, outputTokens: 2_000 }).toFixed()).toBe("0.002");
  });

  it("refuses to guess prices for an unknown model", () => {
    expect(() => modelPricing("claude-unknown")).toThrow(/No pricing recorded/);
    expect(MODELS.opus.id).toBe("claude-opus-5-5");
  });
});
