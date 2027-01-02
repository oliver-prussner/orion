import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { scoreRunsRepository, ScoreRunError } from "@/core/db/repositories/score-runs";
import { computeScore, OPPORTUNITY_CURRENT, opportunityVerdict, plainDate, QUALITY_STANDARD_V1, toDecimal, type InputEvidence, type RubricScore, type ScoreInputs } from "@/core/finance";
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

const qualityInputs: ScoreInputs = { roic_5y: metric("0.15"), roic_stability: metric("0.03"), net_debt_to_ebitda: metric("1"), interest_cover: metric("8"), current_ratio: metric("1.6"), cash_conversion: metric("0.95"), share_growth_3y: metric("0.01"), revenue_cagr_5y: metric("0.12"), eps_cagr_5y: metric("0.1"), fcf_ps_cagr_5y: metric("0.1") };

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const sec = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'EGX', 'Example Graphite Ltd (made-up)', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`);
  securityId = sec.rows[0]!.id;
});

describe("score runs", () => {
  it("records a quality run with its inputs and pillars, audited, and reads it back as decimals", async () => {
    const repo = scoreRunsRepository(db, ALICE);
    const result = computeScore(QUALITY_STANDARD_V1, qualityInputs, asOf);
    const run = await repo.record({ securityId, result, inputs: qualityInputs, trigger: "user" });
    expect(run).toMatchObject({ kind: "quality", templateId: QUALITY_STANDARD_V1.id, templateVersion: 1, asOf: "2026-12-19", grade: result.grade, verdict: null });
    expect(run.rawTotal.toFixed(1)).toBe(result.rawTotal.toFixed(1));
    expect(run.inputs.roic_5y).toEqual({ kind: "metric", value: "0.15", period: "FY2026", asOf: "2026-08-28", category: 2, source: "Annual report FY2026 (made-up)" });
    expect(run.pillars.map((p) => p.key)).toEqual(QUALITY_STANDARD_V1.pillars.map((p) => p.key));
    const audit = await client.query<{ actor: string }>("select actor from audit_log where entity_type = 'score_runs' and entity_id = $1", [run.id]);
    expect(audit.rows).toEqual([{ actor: "user" }]);
  });

  it("stores the opportunity verdict and keeps the newest run of each kind as current", async () => {
    const repo = scoreRunsRepository(db, ALICE);
    const quality = computeScore(QUALITY_STANDARD_V1, qualityInputs, asOf);
    const oppInputs: ScoreInputs = { excess_return_3y: metric("-0.02"), upside_to_downside: metric("1.5"), bear_loss: metric("0.3"), growth_gap: metric("0"), claims_checked: metric("0.5"), surprise_record: judged(5) };
    const opp = computeScore(OPPORTUNITY_CURRENT, oppInputs, asOf);
    const verdict = opportunityVerdict(opp, quality, { belowRequiredReturn: true, hasBearCase: false, killCriterionBroken: false, policyBreach: false, seriousRedFlags: false, qualityGrade: quality.grade, newsSinceValuation: null, oldPriceFrom: null });
    const run = await repo.record({ securityId, result: opp, inputs: oppInputs, verdict, trigger: "job:score-refresh" });
    expect(run.verdict).toEqual({ score: verdict.score?.toString() ?? null, capped: verdict.capped, action: verdict.action, reasons: [...verdict.reasons] });
    const second = await repo.record({ securityId, result: quality, inputs: qualityInputs, trigger: "user" });
    const latest = (await repo.latestBySecurity([securityId])).get(securityId)!;
    expect(latest.quality!.id).toBe(second.id);
    expect(latest.opportunity!.id).toBe(run.id);
    expect((await repo.history(securityId, "quality")).map((r) => r.id)[0]).toBe(second.id);
  });

  it("refuses a verdict on a quality score and an unknown security", async () => {
    const repo = scoreRunsRepository(db, ALICE);
    const quality = computeScore(QUALITY_STANDARD_V1, qualityInputs, asOf);
    const verdict = { score: null, capped: false, action: "insufficient_evidence" as const, reasons: [] };
    await expect(repo.record({ securityId, result: quality, inputs: qualityInputs, verdict, trigger: "user" })).rejects.toThrow(ScoreRunError);
    await expect(repo.record({ securityId: "00000000-0000-4000-8000-0000000000ff", result: quality, inputs: qualityInputs, trigger: "user" })).rejects.toThrow(/Unknown security/);
  });

  it("is a permanent record and is private to its user", async () => {
    const [run] = await scoreRunsRepository(db, ALICE).history(securityId, "quality");
    await expect(client.query("update score_runs set trigger = 'x' where id = $1", [run!.id])).rejects.toThrow(/permanent record/);
    await expect(client.query("delete from score_runs where id = $1", [run!.id])).rejects.toThrow(/permanent record/);
    const bob = scoreRunsRepository(db, BOB);
    expect(await bob.get(run!.id)).toBeNull();
    expect((await bob.latestBySecurity([securityId])).size).toBe(0);
  });
});
