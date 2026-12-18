import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { OutcomeInputError, outcomesRepository } from "@/core/db/repositories/outcomes";
import { plainDate, toDecimal } from "@/core/finance";
import type { ObservedOutcome } from "@/core/valuation/outcomes";
import { asUser, createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let sec = "";

// Made-up company and figures.
const observed = (metric: ObservedOutcome["metric"], value: string, period = "FY2025"): ObservedOutcome => ({
  fiscalPeriod: period,
  periodEnd: plainDate(`${period.slice(2)}-06-30`),
  metric,
  value: toDecimal(value),
  currency: "AUD",
  sourceDetail: `test ${period}`,
});

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const ex = await client.query<{ id: string }>("select id from exchanges where code = 'ASX'");
  const r = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) values ($1, 'OUT', 'Outcome Test Ltd', 'stock', 'AUD') returning id`, [ex.rows[0]!.id]);
  sec = r.rows[0]!.id;
});

describe("outcomes repository", () => {
  it("records results from statements once, and only new or changed values afterwards", async () => {
    const repo = outcomesRepository(db, ALICE);
    const first = await repo.recordFromStatements(sec, [observed("revenue", "100"), observed("ebit", "20"), observed("revenue", "90", "FY2024")]);
    expect(first).toHaveLength(3);
    expect(await repo.recordFromStatements(sec, [observed("revenue", "100"), observed("ebit", "20")])).toEqual([]);
    const restated = await repo.recordFromStatements(sec, [observed("revenue", "101"), observed("ebit", "20")]);
    expect(restated.map((o) => [o.metric, o.value.toString()])).toEqual([["revenue", "101"]]);
    const current = await repo.current(sec);
    expect(current.map((o) => [o.fiscalPeriod, o.metric, o.value.toString(), o.source])).toEqual([
      ["FY2025", "revenue", "101", "statements"],
      ["FY2025", "ebit", "20", "statements"],
      ["FY2024", "revenue", "90", "statements"],
    ]);
    expect((await repo.history(sec)).filter((o) => o.fiscalPeriod === "FY2025" && o.metric === "revenue")).toHaveLength(2);
    const audit = await client.query("select 1 from audit_log where user_id = $1 and entity_type = 'outcomes'", [ALICE]);
    expect(audit.rows).toHaveLength(4);
  });

  it("records a manual correction as a newer row and keeps rows immutable", async () => {
    const repo = outcomesRepository(db, ALICE);
    const saved = await repo.recordManual(sec, { ...observed("ebit", "21"), sourceDetail: " Annual report p. 4 " });
    expect([saved.source, saved.sourceDetail]).toEqual(["manual", "Annual report p. 4"]);
    expect((await repo.current(sec)).find((o) => o.metric === "ebit")!.value.toString()).toBe("21");
    await expect(repo.recordManual(sec, { ...observed("ebit", "1"), sourceDetail: " " })).rejects.toThrow(OutcomeInputError);
    await expect(client.query("update outcomes set value = 0 where id = $1", [saved.id])).rejects.toThrow(/immutable/);
    await expect(client.query("delete from outcomes where id = $1", [saved.id])).rejects.toThrow(/immutable/);
  });

  it("keeps outcomes private", async () => {
    expect(await outcomesRepository(db, BOB).current(sec)).toEqual([]);
    const seen = await asUser(client, BOB, (tx) => tx.query("select id from outcomes"));
    expect(seen.rows).toHaveLength(0);
  });
});
