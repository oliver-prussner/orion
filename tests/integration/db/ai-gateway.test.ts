import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { aiRunsRepository, type AiRunsRepository } from "@/core/db/repositories/ai-runs";
import {
  AiBudgetError,
  AiDisabledError,
  AiOutputError,
  NO_SPEND_BUDGET,
  definePrompt,
  disabledModelClient,
  importManualRun,
  runPrompt,
  type ModelClient,
} from "@/core/ai";
import { toDecimal } from "@/core/finance";
import { asUser, createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";

// A test-only prompt; real prompts arrive with Research (B7).
const summarise = definePrompt({
  id: "test.summarise",
  version: 1,
  model: "claude-opus-5-5",
  maxOutputTokens: 1_000,
  system: "Summarise.",
  render: (input: { text: string }) => input.text,
  outputSchema: z.object({ summary: z.string().min(1) }),
});

const fakeClient = (rawOutput: string): ModelClient => ({
  async complete(request) {
    expect(request.outputJsonSchema).toMatchObject({ type: "object" });
    return { model: request.model, rawOutput, usage: { inputTokens: 1_000, outputTokens: 500 } };
  },
});

const budget = { perRunUsd: toDecimal("1"), monthlyUsd: toDecimal("10") };
let client: PGlite;
let runs: AiRunsRepository;
const now = () => new Date("2026-12-16T07:00:00Z");

beforeEach(async () => {
  const t = await createTestDatabase();
  client = t.client;
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  runs = aiRunsRepository(t.db, ALICE);
});

const run = (clientImpl: ModelClient, b = budget, estimatedInputTokens = 1_000) =>
  runPrompt({ prompt: summarise, input: { text: "hello" }, estimatedInputTokens, client: clientImpl, runs, budget: b, now, inputRefs: { sources: ["s1"] } });

describe("AI gateway", () => {
  it("blocks every API run while no spend is approved (D-018), and records it", async () => {
    await expect(run(fakeClient('{"summary":"x"}'), NO_SPEND_BUDGET)).rejects.toBeInstanceOf(AiBudgetError);
    const rows = await client.query<{ status: string }>("select status from ai_runs");
    expect(rows.rows).toEqual([{ status: "blocked_by_budget" }]);
  });

  it("refuses with a clear error when no API client is configured", async () => {
    await expect(run(disabledModelClient)).rejects.toBeInstanceOf(AiDisabledError);
    const rows = await client.query<{ status: string; error: string }>("select status, error from ai_runs");
    expect(rows.rows[0]).toMatchObject({ status: "failed", error: expect.stringMatching(/D-018/) });
  });

  // 1,000 input x $4/M + 500 output x $20/M = 0.004 + 0.01 = $0.014.
  it("validates output, records tokens, cost and input references", async () => {
    const { runId, output } = await run(fakeClient('{"summary":"A short summary."}'));
    expect(output).toEqual({ summary: "A short summary." });
    const row = await runs.get(runId);
    expect(row).toMatchObject({
      status: "succeeded",
      origin: "api",
      promptId: "test.summarise",
      promptVersion: 1,
      inputTokens: 1_000,
      outputTokens: 500,
      costUsd: "0.014",
      inputRefs: { sources: ["s1"] },
    });
  });

  it("records and rejects output that breaks the schema or is not JSON", async () => {
    await expect(run(fakeClient('{"summary":""}'))).rejects.toBeInstanceOf(AiOutputError);
    await expect(run(fakeClient("Sure! Here is the summary"))).rejects.toThrow(/not valid JSON/);
    const rows = await client.query<{ status: string; raw_output: string }>("select status, raw_output from ai_runs order by created_at");
    expect(rows.rows.map((r) => r.status)).toEqual(["invalid_output", "invalid_output"]);
    expect(rows.rows[1]?.raw_output).toBe("Sure! Here is the summary");
  });

  // Worst case = 1,000 x $4/M + 1,000 max output x $20/M = $0.024.
  it("enforces per-run and monthly caps on the worst-case cost", async () => {
    await expect(run(fakeClient('{"summary":"x"}'), { perRunUsd: toDecimal("0.02"), monthlyUsd: toDecimal(10) })).rejects.toThrow(/per-run cap/);
    await run(fakeClient('{"summary":"x"}'), { perRunUsd: toDecimal(1), monthlyUsd: toDecimal("0.04") });
    // $0.014 spent; another worst case of $0.024 would make $0.038, under $0.04.
    await run(fakeClient('{"summary":"x"}'), { perRunUsd: toDecimal(1), monthlyUsd: toDecimal("0.04") });
    // $0.028 spent; $0.028 + $0.024 = $0.052 is over.
    await expect(run(fakeClient('{"summary":"x"}'), { perRunUsd: toDecimal(1), monthlyUsd: toDecimal("0.04") })).rejects.toThrow(/this month/);
    expect(await runs.spendSince(new Date("2026-12-01T00:00:00Z"))).toBe("0.028");
  });

  it("imports output from a Claude subscription session through the same checks, at no cost", async () => {
    const { runId } = await importManualRun({
      prompt: summarise,
      rawOutput: '{"summary":"From a claude.ai session."}',
      sessionDescription: "claude.ai session (Claude Opus 5.5), 2026-12-16",
      runs,
      now,
    });
    expect(await runs.get(runId)).toMatchObject({ origin: "manual_import", costUsd: "0", status: "succeeded" });
    await expect(
      importManualRun({ prompt: summarise, rawOutput: '{"wrong":1}', sessionDescription: "s", runs, now }),
    ).rejects.toBeInstanceOf(AiOutputError);
  });

  it("keeps runs append-only and private to their user", async () => {
    await run(fakeClient('{"summary":"x"}'));
    await expect(client.query("update ai_runs set cost_usd = 0")).rejects.toThrow(/append-only/);
    await expect(client.query("delete from ai_runs")).rejects.toThrow(/append-only/);
    const seen = await asUser(client, BOB, (tx) => tx.query("select * from ai_runs"));
    expect(seen.rows).toHaveLength(0);
  });
});
