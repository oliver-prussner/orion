import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { valuationsRepository, ValuationVersionError } from "@/core/db/repositories/valuations";
import { predictionsRepository } from "@/core/db/repositories/predictions";
import { exampleExplorerInputs, exampleValuationInputs } from "@/core/valuation/example-inputs";
import { asUser, createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let securityId: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  // Made-up security; real holdings never go in the repository.
  const sec = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency) select id, 'TST', 'Test Resources Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`,
  );
  securityId = sec.rows[0]!.id;
});

const save = (userId: string, changeSummary?: string) =>
  valuationsRepository(db, userId).saveVersion({ securityId, asOf: plainDate("2026-12-16"), inputs: exampleValuationInputs, dataSnapshot: { source: "test" }, changeSummary });

describe("valuations repository", () => {
  it("saves a version with outputs computed from its inputs, forecasts and an audit entry", async () => {
    const v = await save(ALICE);
    expect(v.versionNumber).toBe(1);
    expect(v.baseValuePerShare.toFixed(6)).toBe("17.309091");
    expect(v.lowValuePerShare.toFixed(6)).toBe("6.590909");
    expect(v.ticker).toBe("TST");
    const forecasts = await client.query<{ n: number }>("select count(*)::int as n from valuation_forecasts where version_id = $1", [v.id]);
    expect(forecasts.rows[0]!.n).toBe(18);
    const audit = await client.query("select 1 from audit_log where entity_type = 'valuation_versions' and entity_id = $1", [v.id]);
    expect(audit.rows).toHaveLength(1);
  });

  it("numbers versions and requires a change summary after the first", async () => {
    await expect(save(ALICE)).rejects.toThrow(ValuationVersionError);
    const v2 = await save(ALICE, "Lower margins after the half-year result.");
    expect(v2.versionNumber).toBe(2);
    const latest = await valuationsRepository(db, ALICE).latestIntrinsicValues();
    expect(latest.get(securityId)).toMatchObject({ versionNumber: 2, currency: "AUD", asOf: "2026-12-16" });
    expect((await valuationsRepository(db, ALICE).listLatest()).map((x) => x.versionNumber)).toEqual([2]);
  });

  it("reads expected returns, downside and risk tier from the latest version (issue #192)", async () => {
    const v3 = await valuationsRepository(db, ALICE).saveVersion({
      securityId,
      asOf: plainDate("2026-12-17"),
      inputs: { ...exampleValuationInputs, riskTier: "growth", riskTierReason: "Depends on the second product line." },
      dataSnapshot: { source: "test" },
      changeSummary: "Risk tier added.",
    });
    const r = (await valuationsRepository(db, ALICE).latestExpectedReturns([securityId])).get(securityId)!;
    expect(r).toMatchObject({ versionId: v3.id, versionNumber: 3, riskTier: "growth", currency: "AUD" });
    // Price 12; values from src/core/valuation/inputs.test.ts.
    expect(r.expectedYearlyReturn![1]!.toFixed(6)).toBe("0.386239"); // method 2: bear held flat (D-036)
    expect(r.expectedYearlyReturn![3]).toBeDefined();
    expect(r.downside!.toFixed(6)).toBe("0.450758");
    expect(r.price!.toFixed(2)).toBe("12.00");
    expect((await valuationsRepository(db, BOB).latestExpectedReturns()).size).toBe(0);
  });

  it("refuses to change or delete a saved version or forecast", async () => {
    await expect(client.query("update valuation_versions set notes = 'x'")).rejects.toThrow(/immutable/);
    await expect(client.query("delete from valuation_versions")).rejects.toThrow(/immutable/);
    await expect(client.query("delete from valuation_forecasts")).rejects.toThrow(/immutable/);
  });

  it("keeps users apart in code and in the database", async () => {
    expect((await valuationsRepository(db, BOB).listLatest())).toEqual([]);
    expect((await valuationsRepository(db, BOB).latestIntrinsicValues()).size).toBe(0);
    const seen = await asUser(client, BOB, (tx) => tx.query("select id from valuation_versions"));
    expect(seen.rows).toHaveLength(0);
    const [aliceVersion] = (await client.query<{ id: string }>("select id from valuation_versions limit 1")).rows;
    await expect(
      client.query("insert into valuation_forecasts (user_id, version_id, scenario, year, fiscal_period, metric, value) values ($1, $2, 'base', 9, 'FY2035', 'revenue', 1)", [BOB, aliceVersion!.id]),
    ).rejects.toThrow(/does not belong/);
  });
});

describe("explorer versions (issue #198)", () => {
  it("saves a risked NAV version without forecasts, reads it back narrowed and records price-only predictions", async () => {
    const sec = await client.query<{ id: string }>(
      `insert into securities (exchange_id, ticker, name, type, currency) select id, 'TSX', 'Test Explorer Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`,
    );
    const explorerId = sec.rows[0]!.id;
    const repo = valuationsRepository(db, ALICE);
    const v = await repo.saveVersion({ securityId: explorerId, asOf: plainDate("2026-12-18"), inputs: exampleExplorerInputs, dataSnapshot: { source: "test" } });
    expect(v.method).toBe("risked_nav");
    if (v.method !== "risked_nav") throw new Error("expected an explorer version");
    expect(v.baseValuePerShare.toDecimalPlaces(6).toString()).toBe("0.4");
    expect(v.lowValuePerShare.toDecimalPlaces(6).toString()).toBe("0.066667");
    expect(v.inputs.assets).toHaveLength(2);
    expect(v.outputs.scenarios.base.netAssetValue).toBe("40");
    const forecasts = await client.query("select 1 from valuation_forecasts where version_id = $1", [v.id]);
    expect(forecasts.rows).toHaveLength(0);

    const latest = (await repo.latestExpectedReturns([explorerId])).get(explorerId)!;
    expect(latest.riskTier).toBe("speculative");
    expect(latest.expectedYearlyReturn![1]!.toDecimalPlaces(6).toString()).toBe("0.844444");

    await predictionsRepository(db, ALICE).syncFromValuations();
    const kinds = await client.query<{ kind: string }>("select kind from predictions where valuation_version_id = $1 order by kind, horizon_years", [v.id]);
    // No forecast years, so no results-based scenario prediction: price convergence and the three return horizons.
    expect(kinds.rows.map((r) => r.kind)).toEqual(["expected_return", "expected_return", "expected_return", "price_convergence"]);
  });
});
