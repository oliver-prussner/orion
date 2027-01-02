import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { credibilityRepository } from "@/core/db/repositories/credibility";
import { companyStatementsRepository } from "@/core/db/repositories/company-statements";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { addDays, dateInTimeZone, QUALITY_STANDARD_V1 } from "@/core/finance";
import { refreshScores, SCORE_REFRESH_TRIGGER } from "@/core/research/opportunity-refresh";
import { refreshQualityScore } from "@/core/research/quality-refresh";
import { STORED_STATEMENTS_SOURCE } from "@/core/research/statement-metrics";
import { importStatementsFile } from "@/core/statements";
import { exampleStatementsFile } from "@/core/statements/fixtures/example-statements";
import { buildQualityScore } from "@/core/research/quality-score";
import { createTestDatabase, createUser } from "./test-database";

// Made-up company, accounts and judgements.
const ALICE = "00000000-0000-4000-8000-0000000d0731";
const BOB = "00000000-0000-4000-8000-0000000d0732";
// Counted from the day of the run: imported accounts are dated when they are stored, and a score may not use later evidence.
const scoredOn = dateInTimeZone(new Date(), "Australia/Sydney");
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice-quality@example.com");
  await createUser(client, BOB, "bob-quality@example.com");
});

describe("refreshing quality scores when accounts arrive (D-086)", () => {
  it("counts new accounts, keeps the judgements and their dates, and adds nothing the next day", async () => {
    const file = exampleStatementsFile();
    const master = securityMasterRepository(db);
    const { rows } = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, $1, $2, 'stock', 'AUD' from exchanges where code = 'ASX' returning id`, [file.company.code, file.company.name]);
    const securityId = rows[0]!.id;
    const runs = scoreRunsRepository(db, ALICE);
    const judgements = { pricing_power: { score: 7.5, reason: "Made-up." } };
    const metrics = { current_ratio: { value: "1.1", source: "Made-up report", category: 2 } };
    const first = buildQualityScore({ template: QUALITY_STANDARD_V1, statements: [], judgements, metrics, today: scoredOn });
    await runs.record({ securityId, result: first.result, inputs: first.inputs, trigger: "user" });
    expect(await refreshQualityScore(db, ALICE, securityId, scoredOn)).toBeNull();

    await importStatementsFile({ securities: master, companyStatements: companyStatementsRepository(db, ALICE) }, ALICE, JSON.stringify(file), "made-up.json");
    const later = addDays(scoredOn, 10);
    expect(await refreshScores(db, BOB, later)).toEqual({ checked: 0, updated: 0 });
    expect(await refreshScores(db, ALICE, later)).toEqual({ checked: 1, updated: 1 });
    const [now, before] = await runs.history(securityId, "quality");
    expect(now).toMatchObject({ trigger: SCORE_REFRESH_TRIGGER, asOf: later });
    expect(now!.coverage.greaterThan(before!.coverage)).toBe(true);
    expect(now!.inputs.pricing_power).toEqual(before!.inputs.pricing_power);
    // The accounts win over the figure given while there were none.
    expect(now!.inputs.current_ratio).toMatchObject({ source: STORED_STATEMENTS_SOURCE });
    expect(await refreshScores(db, ALICE, addDays(later, 1))).toEqual({ checked: 1, updated: 0 });
    expect(await runs.history(securityId, "quality")).toHaveLength(2);
  });
});

describe("the record of management's promises in the quality score (D-209)", () => {
  it("replaces a figure typed in once four results are known, and follows each new one", async () => {
    const { rows } = await client.query<{ id: string }>("insert into securities (exchange_id, ticker, name, type, currency) select id, 'EXPR', 'Example Promises', 'stock', 'AUD' from exchanges where code = 'ASX' returning id");
    const securityId = rows[0]!.id;
    const runs = scoreRunsRepository(db, ALICE);
    const promises = credibilityRepository(db, ALICE);
    const metrics = { guidance_delivery: { value: "1", source: "Made-up count", category: 7 } };
    const first = buildQualityScore({ template: QUALITY_STANDARD_V1, statements: [], judgements: {}, metrics, today: scoredOn });
    await runs.record({ securityId, result: first.result, inputs: first.inputs, trigger: "user" });
    const add = async (outcome: "delivered" | "partly" | "missed") => {
      const madeOn = addDays(scoredOn, -400);
      const p = await promises.add({ securityId, kind: "guidance", statement: `Made-up promise, ${outcome}`, madeOn, dueBy: addDays(scoredOn, -100), sourceDescription: "Made-up results" });
      await promises.resolve(p.id, { outcome, resolvedOn: addDays(scoredOn, -60), resolutionSource: "Made-up report" });
    };
    for (const o of ["delivered", "delivered", "missed"] as const) await add(o);
    expect(await refreshQualityScore(db, ALICE, securityId, scoredOn)).toBeNull();

    await add("partly");
    // 2 kept and 1 partly of 4: (2 + 0.5) / 4.
    const run = await refreshQualityScore(db, ALICE, securityId, scoredOn);
    expect(run!.inputs.guidance_delivery).toMatchObject({ value: "0.625", source: expect.stringContaining("2 kept, 1 partly and 1 missed, of 4") });
    expect(await refreshQualityScore(db, ALICE, securityId, scoredOn)).toBeNull();

    await add("delivered");
    expect((await refreshQualityScore(db, ALICE, securityId, scoredOn))!.inputs.guidance_delivery).toMatchObject({ value: "0.7" });
  });
});
