import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { compareForecasts, currency, plainDate, summariseAccuracy, toDecimal } from "@/core/finance";
import { journalRepository } from "@/core/db/repositories/journal";
import { outcomesRepository } from "@/core/db/repositories/outcomes";
import { retrospectivesRepository } from "@/core/db/repositories/retrospectives";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up company and figures only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const AUD = currency("AUD");
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let securityId: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney')`);
  const sec = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency) select id, 'RET', 'Retro Ltd', 'stock', 'AUD' from exchanges where code = 'TST' returning id`,
  );
  securityId = sec.rows[0]!.id;
});

describe("retrospectives", () => {
  it("compares a valuation's stored forecasts with recorded outcomes", async () => {
    const version = await valuationsRepository(db, ALICE).saveVersion({ securityId, asOf: plainDate("2026-12-16"), inputs: exampleValuationInputs, dataSnapshot: { source: "test" } });
    const outcomes = outcomesRepository(db, ALICE);
    const FY27 = plainDate("2027-06-30");
    await outcomes.recordManual({ securityId, fiscalPeriod: "FY2027", periodEnd: FY27, metric: "revenue", value: toDecimal("104500000"), currency: AUD, description: "FY2027 annual report" });
    await outcomes.recordManual({ securityId, fiscalPeriod: "FY2027", periodEnd: FY27, metric: "ebit", value: toDecimal("25000000"), currency: AUD, description: "FY2027 annual report" });

    const [stored] = await retrospectivesRepository(db, ALICE).forecastsForSecurity(securityId);
    expect(stored).toMatchObject({ versionId: version.id, versionNumber: 1, currency: "AUD" });
    expect(stored!.forecasts).toHaveLength(18);
    expect(await retrospectivesRepository(db, ALICE).forecastsBySecurity()).toEqual(new Map([[securityId, [stored]]]));

    const comparisons = compareForecasts(stored!.forecasts, await outcomes.current(securityId), stored!.currency);
    const revenue = comparisons.find((c) => c.fiscalPeriod === "FY2027" && c.metric === "revenue")!;
    // Forecast bear 100m, base 110m, bull 110m; reported 104.5m.
    expect(revenue.error!.toString()).toBe("-5500000");
    expect(revenue.withinRange).toBe(true);
    const s = summariseAccuracy(comparisons);
    // Revenue -5.26% in range; EBIT 25m against 10m-22m, +12% out of range; the rest not reported yet.
    expect(s).toMatchObject({ compared: 2, notComparable: 4 });
    expect(s.hitRate!.toString()).toBe("0.5");
    expect(s.meanAbsolutePercentError!.toFixed(6)).toBe("0.086316");
    expect(s.bias!.toFixed(6)).toBe("0.033684");
  });

  it("writes a lessons entry linked to a decision and a valuation, audited and permanent", async () => {
    const decision = await journalRepository(db, ALICE).recordDecision({ securityId, action: "buy", decidedOn: "2026-12-17", reasons: "Margin of safety", researchVersionId: null, thesisId: null });
    const [version] = await valuationsRepository(db, ALICE).listVersions(securityId);
    const repo = retrospectivesRepository(db, ALICE);
    const r = await repo.write({ securityId, decisionId: decision.id, valuationVersionId: version!.id, writtenOn: plainDate("2027-09-01"), wentRight: "Revenue held up", wentWrong: " ", failedAssumptions: "Margins", lessons: "Be less conservative on margins" });
    expect(r).toMatchObject({ wentWrong: null, failedAssumptions: "Margins" });
    expect((await repo.listForSecurity(securityId)).map((x) => x.id)).toEqual([r.id]);
    const audit = await client.query(`select 1 from audit_log where entity_type = 'retrospectives' and entity_id = $1`, [r.id]);
    expect(audit.rows).toHaveLength(1);

    await expect(repo.write({ securityId, writtenOn: plainDate("2027-09-01"), lessons: "  " })).rejects.toThrow(/Write the lessons/);
    await expect(client.query("update retrospectives set lessons = 'x'")).rejects.toThrow(/permanent record/);
    await expect(client.query("delete from retrospectives")).rejects.toThrow(/permanent record/);
  });

  it("keeps each user's retrospectives and forecasts to themselves", async () => {
    expect((await asUser(client, BOB, (tx) => tx.query("select id from retrospectives"))).rows).toHaveLength(0);
    expect(await retrospectivesRepository(db, BOB).forecastsForSecurity(securityId)).toEqual([]);
    expect((await retrospectivesRepository(db, BOB).forecastsBySecurity()).size).toBe(0);
    const [decision] = (await client.query<{ id: string }>("select id from investment_decisions limit 1")).rows;
    await expect(retrospectivesRepository(db, BOB).write({ securityId, decisionId: decision!.id, writtenOn: plainDate("2027-09-01"), lessons: "x" })).rejects.toThrow();
  });
});
