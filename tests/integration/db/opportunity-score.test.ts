import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { addDays, plainDate } from "@/core/finance";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { buildOpportunityScore, loadOpportunityFacts } from "@/modules/research/services/opportunity-score";
import { createTestDatabase, createUser } from "./test-database";

// Made-up security, valuation and prices.
const ALICE = "00000000-0000-4000-8000-0000000001b5";
const BOB = "00000000-0000-4000-8000-0000000001b6";
const today = plainDate("2026-12-19");
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let securityId: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice-oppscore@example.com");
  await createUser(client, BOB, "bob-oppscore@example.com");
  const sec = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'OSX', 'Opportunity Score Ltd (made-up)', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`);
  securityId = sec.rows[0]!.id;
  // The example valuation compares with a price of 12 on 2026-12-15.
  await valuationsRepository(db, ALICE).saveVersion({ securityId, asOf: plainDate("2026-12-16"), inputs: exampleValuationInputs, dataSnapshot: { source: "test" } });
  // 220 trading days of closes at 10, then 15 today.
  for (let i = 220; i >= 1; i--) {
    await client.query(`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) values ($1, $2, '10', 'AUD', 'test', 'personal', now())`, [securityId, addDays(today, -i)]);
  }
  await client.query(`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) values ($1, $2, '15', 'AUD', 'test', 'personal', now())`, [securityId, today]);
});

describe("opportunity score from Orion's records", () => {
  it("measures the factors at today's close and records a run with its verdict", async () => {
    const { facts, gates } = await loadOpportunityFacts(db, ALICE, securityId, today);
    // Newest 200 closes: 199 at 10 and today's 15, average 10.025.
    expect(facts.inputs.price_to_200d?.kind === "metric" && facts.inputs.price_to_200d.value.toFixed(6)).toBe("1.496259");
    expect(facts.inputs.bear_loss?.evidence.asOf).toBe("2026-12-19");
    // No resolved forecasts yet: used as forecast, against the suggested 10% required return.
    expect(facts.inputs.excess_return_3y?.evidence.source).toMatch(/Used as forecast: Not enough resolved forecasts/);
    expect(facts.inputs.excess_return_3y?.evidence.source).toMatch(/required return of 10%/);
    // The expectation gap is worked out again at today's close, with no stored statements to compare with.
    expect(facts.inputs.growth_gap?.evidence.source).toMatch(/At 15 \(2026-12-19\) the price assumes .* no stored history to compare with\.$/);
    expect(facts.inputs.growth_gap?.evidence.asOf).toBe("2026-12-19");
    expect(gates).toEqual({ hasBearCase: false, killCriterionBroken: false, quality: null });

    const score = buildOpportunityScore({
      facts,
      judgements: { catalyst_strength: { score: 5, reason: "Results in February (made-up)." }, portfolio_fit: { score: 0, reason: "Would break the sector limit (made-up)." } },
      metrics: { liquidity_multiple: { value: "30", source: "Made-up turnover", category: 1 } },
      gates,
      today,
    });
    await scoreRunsRepository(db, ALICE).record({ securityId, result: score.result, inputs: score.inputs, verdict: score.verdict, trigger: "user" });
    const [run] = await scoreRunsRepository(db, ALICE).history(securityId, "opportunity", 1);
    expect(run!.inputs.excess_return_3y?.source).toMatch(/^Valuation version 1 \(Discounted cash flow, 2026-12-16\)/);
    expect(run!.inputs.portfolio_fit).toMatchObject({ kind: "rubric", score: 0 });
    expect(run!.verdict).not.toBeNull();
    expect(await scoreRunsRepository(db, BOB).history(securityId, "opportunity", 1)).toEqual([]);
  });

  it("refuses a hand-entered figure for a factor Orion measures", async () => {
    const { facts, gates } = await loadOpportunityFacts(db, ALICE, securityId, today);
    expect(() => buildOpportunityScore({ facts, judgements: {}, metrics: { bear_loss: { value: "0.1", source: "x", category: 7 } }, gates, today })).toThrow(/worked out by Orion/);
  });
});
