import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { computeScore, OPPORTUNITY_CURRENT, opportunityVerdict, plainDate, QUALITY_STANDARD_V1, toDecimal, type InputEvidence, type RubricScore, type ScoreInputs } from "@/core/finance";
import { loadOpportunityCards } from "@/modules/dashboard/services/opportunities";
import { createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let securityId: string;

const ev: InputEvidence = { asOf: plainDate("2026-08-28"), category: 2, source: "Annual report FY2026 (made-up)", period: "FY2026" };
const metric = (value: string) => ({ kind: "metric" as const, value: toDecimal(value), evidence: ev });
const judged = (score: RubricScore) => ({ kind: "rubric" as const, score, evidence: ev, reason: "test judgement" });
const asOf = plainDate("2026-12-19");

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const sec = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'OPX', 'Opportunity Example Ltd (made-up)', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`);
  securityId = sec.rows[0]!.id;
  const qualityInputs: ScoreInputs = { roic_5y: metric("0.15"), roic_stability: metric("0.03"), net_debt_to_ebitda: metric("1"), interest_cover: metric("8"), current_ratio: metric("1.6"), cash_conversion: metric("0.95"), share_growth_3y: metric("0.01"), revenue_cagr_5y: metric("0.12"), eps_cagr_5y: metric("0.1"), fcf_ps_cagr_5y: metric("0.1"), pricing_power: judged(7.5), moat_rubric: judged(7.5), market_share: judged(5), runway: judged(7.5), growth_trend: judged(5), capital_allocation: judged(7.5), insider_alignment: judged(5), governance: judged(7.5), competitive_intensity: judged(5), cyclicality: judged(5), disruption: judged(5) };
  const quality = computeScore(QUALITY_STANDARD_V1, qualityInputs, asOf);
  const oppInputs: ScoreInputs = { excess_return_3y: metric("0.04"), upside_to_downside: metric("2"), bear_loss: metric("0.3"), growth_gap: metric("0.05"), claims_checked: metric("0.8"), surprise_record: judged(7.5), revisions: judged(7.5), catalyst_strength: judged(7.5), price_to_200d: metric("0.95"), independent_confirmation: judged(7.5), liquidity_multiple: metric("50"), portfolio_fit: judged(7.5) };
  const opp = computeScore(OPPORTUNITY_CURRENT, oppInputs, asOf);
  const verdict = opportunityVerdict(opp, quality, { belowRequiredReturn: false, hasBearCase: false, killCriterionBroken: false, policyBreach: false, seriousRedFlags: false, qualityGrade: quality.grade, newsSinceValuation: null, oldPriceFrom: null });
  const repo = scoreRunsRepository(db, ALICE);
  await repo.record({ securityId, result: quality, inputs: qualityInputs, trigger: "user" });
  await repo.record({ securityId, result: opp, inputs: oppInputs, verdict, trigger: "user" });
});

describe("loadOpportunityCards", () => {
  it("ranks the user's scored companies and says what is missing", async () => {
    const result = await loadOpportunityCards(db, ALICE, asOf, new Map([[securityId, ["Grade: below 1% at depth."]]]));
    expect(result.notEnoughEvidence).toEqual([]);
    expect(result.cards.map((c) => c.securityId)).toEqual([securityId]);
    const card = result.cards[0]!;
    expect(card.ticker).toBe("OPX");
    expect(card.quality).not.toBeNull();
    expect(card.reasons.at(-1)).toMatch(/^Strongest: .+; weakest: .+$/);
    // No prices, bear case or idea card stored: each says so rather than inventing one.
    expect(card.risk).toBeNull();
    expect(card.bearCase).toBeNull();
    expect(card.bearValue).toBeNull();
    expect(card.provenWrong).toEqual(["Grade: below 1% at depth."]);
  });

  it("shows nothing of another user's scores", async () => {
    const result = await loadOpportunityCards(db, BOB, asOf, new Map());
    expect(result.cards).toEqual([]);
    expect(result.notEnoughEvidence).toEqual([]);
  });
});
