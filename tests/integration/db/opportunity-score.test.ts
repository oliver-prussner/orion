import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { evidenceChecksRepository } from "@/core/db/repositories/evidence-checks";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { researchRepository } from "@/core/db/repositories/research";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { addDays, plainDate } from "@/core/finance";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { buildOpportunityScore, loadOpportunityFacts } from "@/core/research/opportunity-score";
import { runTool } from "@/core/ai/tools/run";
import { ORION_TOOLS } from "@/core/ai/tools/orion-tools";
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
    expect(facts.inputs.growth_gap?.evidence.source).toMatch(/At \$15\.00 \(2026-12-19\) the price assumes .* no stored history to compare with\.$/);
    expect(facts.inputs.growth_gap?.evidence.asOf).toBe("2026-12-19");
    // From 10 to 15 overnight with no trading stored: it may be a share merger, so a pick waits for a new valuation (D-118).
    expect(gates).toEqual({
      hasBearCase: false, killCriterionBroken: false, quality: null, oldPriceFrom: null,
      newsSinceValuation: "2026-12-19: the share price jumped 50% between two closes without the trading to explain it, so the shares may have been split or merged, or a price is wrong",
    });
    // The same close is too old to act on after 14 days.
    expect((await loadOpportunityFacts(db, ALICE, securityId, addDays(today, 14))).gates.oldPriceFrom).toBeNull();
    expect((await loadOpportunityFacts(db, ALICE, securityId, addDays(today, 15))).gates.oldPriceFrom).toBe("2026-12-19");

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

  it("measures the claims checked and how easily the shares trade, for that user only (D-087)", async () => {
    const before = (await loadOpportunityFacts(db, ALICE, securityId, today)).facts;
    expect(before.gaps).toMatchObject({ claims_checked: "No accepted research yet.", liquidity_multiple: "No stored price yet. Orion collects prices for ASX, NASDAQ, NYSE, LSE, TSX, TSXV, XETRA, STO, HEL only." });
    // The newest 20 closes trade 100 shares a day: 19 at 10 and one at 15, 1,025 a day on average.
    await client.query(`update prices_daily set volume = '100' where security_id = $1`, [securityId]);
    const book = portfolioRepository(db, ALICE);
    const account = await book.createAccount({ name: "Made-up", baseCurrency: "AUD" });
    // 10 shares worth 150 today; the suggested policy allows 20% in one company: 30.
    await book.addTransaction({ accountId: account.id, type: "buy", tradeDate: "2026-12-01", securityId, quantity: "10", price: "10", amount: "100", fees: "0", currency: "AUD" });
    const file = exampleResearchFile();
    const saved = await runTool(ORION_TOOLS.find((t) => t.name === "save_research_draft")!, { db, userId: ALICE, origin: "https://orion.example", now: new Date("2026-12-19T03:00:00Z") }, { file: JSON.stringify({ ...file, security: { exchange: "ASX", code: "OSX", name: "Opportunity Score Ltd (made-up)" } }) });
    if (!saved.ok) throw new Error(JSON.stringify(saved));
    const { versionId } = saved.result as { versionId: string };
    const research = researchRepository(db, ALICE);
    await research.publish(versionId, { now: new Date("2026-12-19T03:00:00Z") });
    const facts = (await loadOpportunityFacts(db, ALICE, securityId, today)).facts;
    expect(facts.inputs.liquidity_multiple).toMatchObject({ evidence: { asOf: today, source: expect.stringContaining("your 20% limit") } });
    expect(facts.inputs.liquidity_multiple?.kind === "metric" && facts.inputs.liquidity_multiple.value.toFixed(4)).toBe("34.1667");
    expect(facts.gaps.claims_checked).toMatch(/^None of the \d+ sourced claims/);
    const sourced = (await research.getVersion(versionId))!.sections.flatMap((x) => x.claims).filter((c) => c.source !== null);
    const checks = evidenceChecksRepository(db, ALICE);
    await checks.saveClaimChecks([{ claimId: sourced[0]!.id, verdict: "supported", excerpt: "Made-up passage.", sourceReadOn: "2026-12-19", note: null }], "Claude");
    const share = async () => (await loadOpportunityFacts(db, ALICE, securityId, today)).facts.inputs.claims_checked;
    const first = await share();
    expect(first?.kind === "metric" && first.value.toFixed(4)).toBe((1 / sourced.length).toFixed(4));
    // ollie's own verdict decides over Claude's.
    await checks.reviewClaim(sourced[0]!.id, "conflicting");
    const second = await share();
    expect(second?.kind === "metric" && second.value.toString()).toBe("0");
    const bob = (await loadOpportunityFacts(db, BOB, securityId, today)).facts;
    expect(bob.gaps).toMatchObject({ claims_checked: "No accepted research yet.", liquidity_multiple: "Orion has no priced holdings to size a position against." });
  });

  it("refuses a hand-entered figure for a factor Orion measures", async () => {
    const { facts, gates } = await loadOpportunityFacts(db, ALICE, securityId, today);
    expect(() => buildOpportunityScore({ facts, judgements: {}, metrics: { bear_loss: { value: "0.1", source: "x", category: 7 } }, gates, today })).toThrow(/worked out by Orion/);
  });
});
