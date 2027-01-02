import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { outcomesRepository } from "@/core/db/repositories/outcomes";
import { predictionsRepository, usersWithValuations } from "@/core/db/repositories/predictions";
import { loadScorecard } from "@/modules/research/services/predictions";
import { loadTrackRecord } from "@/core/predictions/load-track-record";
import { pricesRepository } from "@/core/db/repositories/prices";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { addDays, currency, plainDate, toDecimal } from "@/core/finance";
import type { JobContext } from "@/core/jobs/runner";
import type { FundamentalsPrediction } from "@/core/predictions";
import { recordForecastResults } from "@/core/predictions/record-results";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import type { FinancialStatement } from "@/core/marketdata/types";
import { resolvePredictionsHandler } from "@/core/jobs/handlers/resolve-predictions";
import type { PriceBar } from "@/core/marketdata/types";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { createTestDatabase, createUser } from "./test-database";

// Made-up security and prices; real holdings never go in the repository.
const ALICE = "00000000-0000-4000-8000-00000000000a";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let securityId: string;

const bar = (date: string, close: string): PriceBar => ({
  date: plainDate(date),
  open: null,
  high: null,
  low: null,
  close: toDecimal(close),
  adjustedClose: null,
  volume: null,
  currency: currency("AUD"),
});

const ctx = (day: string) => ({ job: { payload: { day } }, step: <T>(_key: string, fn: () => Promise<T>) => fn() }) as unknown as JobContext;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  const sec = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency) select id, 'PRD', 'Prediction Test Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`,
  );
  securityId = sec.rows[0]!.id;
  // Example inputs: price 12 on 2026-12-15, probabilities 25/50/25.
  await valuationsRepository(db, ALICE).saveVersion({ securityId, asOf: plainDate("2026-12-16"), inputs: exampleValuationInputs, dataSnapshot: { source: "test" } });
});

describe("predictions ledger", () => {
  it("reads predictions from valuation versions once", async () => {
    const ledger = predictionsRepository(db, ALICE);
    expect(await ledger.syncFromValuations()).toBe(5);
    expect(await ledger.syncFromValuations()).toBe(0);
    const rows = await ledger.list(securityId);
    // Enum order: scenario probabilities first, price convergence (added later) last.
    expect(rows.map((r) => [r.kind, r.horizonYears, r.resolvesOn, r.resolutionRule.rule, r.resolutionRule.method])).toEqual([
      ["scenario_probabilities", 3, "2029-12-15", "scenario_fundamentals", 2],
      ["expected_return", 1, "2027-12-15", "realised_return", 2],
      ["expected_return", 3, "2029-12-15", "realised_return", 2],
      ["expected_return", 5, "2031-12-15", "realised_return", 2],
      ["price_convergence", 3, "2029-12-15", "scenario_nearest", 2],
    ]);
    // The example forecasts two years, so scenario odds are checked against FY2028 results.
    expect((rows[0]!.prediction as FundamentalsPrediction).target.fiscalPeriod).toBe("FY2028");
    expect(rows.every((r) => r.madeOn === "2026-12-15" && r.resolution === null && r.ticker === "PRD")).toBe(true);
    expect(await usersWithValuations(db)).toEqual([ALICE]);
    const audit = await client.query("select 1 from audit_log where entity_type = 'predictions'");
    expect(audit.rows).toHaveLength(1);
  });

  it("refuses to change a prediction", async () => {
    await expect(client.query("update predictions set statement = 'better' where user_id = $1", [ALICE])).rejects.toThrow(/immutable/);
    await expect(client.query("delete from predictions where user_id = $1", [ALICE])).rejects.toThrow(/immutable/);
  });

  it("resolves the due ones from stored prices and dividends in the daily job", async () => {
    await pricesRepository(db).upsert(securityId, [bar("2027-12-14", "13")], { provider: "fake", licence: "personal", retrievedAt: new Date("2027-12-15T00:00:00Z") });
    await corporateActionsRepository(db).upsert(
      securityId,
      [{ type: "dividend", exDate: plainDate("2027-06-01"), payDate: null, amount: toDecimal("0.2"), currency: currency("AUD"), frankingPercent: null }],
      { provider: "fake", licence: "personal", retrievedAt: new Date("2027-06-02T00:00:00Z") },
    );
    const handler = resolvePredictionsHandler({
      users: () => usersWithValuations(db),
      predictionsFor: (userId) => predictionsRepository(db, userId),
      prices: pricesRepository(db),
      actions: corporateActionsRepository(db),
      reportedFor: (userId, id) => outcomesRepository(db, userId).current(id),
    });
    // The result is final, so it waits until the Sunday job has read the dividends up to the close.
    expect(await handler(ctx("2027-12-16"))).toMatchObject({ resolved: 0, waiting: 1 });
    const job = await client.query<{ id: string }>("insert into jobs (type, payload, status) values ('sync-corporate-actions', $1, 'succeeded') returning id", [{ day: "2027-12-19" }]);
    await client.query("insert into job_steps (job_id, step_key, result) values ($1, $2, $3)", [job.rows[0]!.id, securityId, { status: "stored", from: "2026-01-01" }]);
    expect(await handler(ctx("2027-12-16"))).toEqual({ day: "2027-12-16", added: 0, resolved: 1, waiting: 0, results: 0 });
    const oneYear = (await predictionsRepository(db, ALICE).list(securityId)).find((r) => r.horizonYears === 1)!;
    // 13 + 0.2 dividend from 12: 10% realised
    expect(oneYear.resolution).toMatchObject({ resolvedOn: "2027-12-14" });
    const outcome = oneYear.resolution!.outcome;
    if (outcome.basis === "fundamentals") throw new Error("expected a price outcome");
    expect(outcome.realisedValue).toBe("13.2");
    expect(toDecimal(outcome.realisedYearlyReturn).toFixed(6)).toBe("0.100000");
    expect(oneYear.resolution!.error).not.toBeNull();
    // Resolved once only.
    expect(await handler(ctx("2027-12-17"))).toEqual({ day: "2027-12-17", added: 0, resolved: 0, waiting: 0, results: 0 });
    await expect(client.query("update prediction_resolutions set error = 0")).rejects.toThrow(/immutable/);
  });

  it("resolves scenario odds on reported results once they are recorded", async () => {
    const handler = resolvePredictionsHandler({
      users: () => usersWithValuations(db),
      predictionsFor: (userId) => predictionsRepository(db, userId),
      prices: pricesRepository(db),
      actions: corporateActionsRepository(db),
      reportedFor: (userId, id) => outcomesRepository(db, userId).current(id),
    });
    const target = ((await predictionsRepository(db, ALICE).list(securityId)).find((r) => r.kind === "scenario_probabilities")!.prediction as FundamentalsPrediction).target;
    // Due on 2029-12-15 but no results recorded yet: waits.
    expect(await handler(ctx("2029-12-16"))).toMatchObject({ resolved: 0 });
    // Made-up reported figures equal to the base forecast.
    for (const m of target.metrics) {
      await outcomesRepository(db, ALICE).recordManual({
        securityId,
        fiscalPeriod: target.fiscalPeriod,
        periodEnd: plainDate("2028-06-30"),
        metric: m.metric,
        value: toDecimal(m.base),
        currency: currency("AUD"),
        description: "Made-up annual report",
      });
    }
    await handler(ctx("2029-12-17"));
    const scenario = (await predictionsRepository(db, ALICE).list(securityId)).find((r) => r.kind === "scenario_probabilities")!;
    expect(scenario.resolution!.outcome).toMatchObject({ basis: "fundamentals", fiscalPeriod: "FY2028", nearestScenario: "base" });
    expect(scenario.resolution!.brierScore!.toString()).toBe("0.375");
    expect(scenario.valuationMethod).toBe("dcf");
  });

  it("builds the track record by method and sector from the resolved ledger", async () => {
    const record = await loadTrackRecord(db, ALICE);
    const all = record.find((g) => g.key === "all")!;
    // The base scenario (highest probability) came closest above.
    expect(all.scenarios).toMatchObject({ count: 1, hits: 1 });
    expect(record.some((g) => g.key === "dcf")).toBe(true);
  });

  it("leaves a valuation corrected within days out of the scorecard and the track record, but keeps it in the ledger", async () => {
    await valuationsRepository(db, ALICE).saveVersion({
      securityId,
      asOf: plainDate("2026-12-16"),
      inputs: exampleValuationInputs,
      dataSnapshot: { source: "test" },
      changeSummary: "Fixed the currency",
    });
    await predictionsRepository(db, ALICE).syncFromValuations();
    const { predictions, corrected, scorecard } = await loadScorecard(db as never, ALICE);
    expect(predictions).toHaveLength(10);
    const first = predictions.find((p) => p.valuationVersionNumber === 1)!;
    expect([...corrected]).toEqual([[first.valuationVersionId, 2]]);
    // Version 1's resolved rows no longer count; version 2's five are open.
    expect(scorecard).toMatchObject({ total: 5, resolved: 0, pending: 5 });
    expect(await loadTrackRecord(db, ALICE)).toEqual([]);
  });

  it("records what was reported for forecast years by itself, never over a typed figure", async () => {
    const annual = (fiscalPeriod: string, periodEnd: string, revenue: string): FinancialStatement => ({
      type: "income",
      fiscalPeriod,
      periodStart: addDays(plainDate(periodEnd), -364),
      periodEnd: plainDate(periodEnd),
      periodLength: "annual",
      accountingStandard: "ifrs",
      currency: currency("AUD"),
      unit: toDecimal(1),
      lineItems: [{ code: "revenue", label: "Revenue", value: toDecimal(revenue) }],
    });
    const other = await client.query<{ id: string }>(
      `insert into securities (exchange_id, ticker, name, type, currency) select id, 'PRO', 'Reported Test Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`,
    );
    const id = other.rows[0]!.id;
    await valuationsRepository(db, ALICE).saveVersion({ securityId: id, asOf: plainDate("2026-12-16"), inputs: exampleValuationInputs, dataSnapshot: { source: "test" } });
    const store = (statements: FinancialStatement[]) => financialStatementsRepository(db).upsert(id, statements, { provider: "test", licence: "personal", retrievedAt: new Date("2027-09-01T00:00:00Z") });
    // The example forecasts FY2027 and FY2028. FY2026 is no forecast year, and an "FY28" that ended before the valuation is a wrong label.
    await store([annual("FY2026", "2026-06-30", "90"), annual("FY27", "2027-06-30", "100"), annual("FY28", "2026-03-31", "80")]);
    expect(await recordForecastResults(db, ALICE)).toBe(1);
    expect(await recordForecastResults(db, ALICE)).toBe(0);
    const results = () => outcomesRepository(db, ALICE).current(id);
    expect((await results()).map((o) => [o.fiscalPeriod, o.metric, o.value.toString()])).toEqual([["FY27", "revenue", "100"]]);
    const audit = await client.query<{ actor: string }>("select actor from audit_log where entity_type = 'outcomes' and after->>'securityId' = $1", [id]);
    expect(audit.rows).toEqual([{ actor: "system" }]);

    await outcomesRepository(db, ALICE).recordManual({ securityId: id, fiscalPeriod: "FY27", periodEnd: plainDate("2027-06-30"), metric: "revenue", value: toDecimal("101"), currency: currency("AUD"), description: "Made-up annual report", correctionReason: "Typed from the report" });
    await store([annual("FY27", "2027-06-30", "102")]);
    expect(await recordForecastResults(db, ALICE)).toBe(0);
    expect((await results())[0]!.value.toString()).toBe("101");
  });
});
