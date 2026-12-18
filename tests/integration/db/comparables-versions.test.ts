import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { ComparablesVersionError, comparablesVersionsRepository } from "@/core/db/repositories/comparables-versions";
import { plainDate, ValuationError } from "@/core/finance";
import type { ComparablesInputs } from "@/core/valuation/comparables-inputs";
import { asUser, createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let target = "";

// Made-up figures from the finance library's golden test: EV/revenue peers 2, 3, 1 -> 13 / 18 / 23 per share.
const company = (id: string, revenue: string) => ({
  companyId: id,
  label: `ASX:${id.slice(0, 4)}`,
  fiscalPeriod: "FY2025",
  periodEnd: "2025-12-31",
  months: 12,
  currency: "AUD" as const,
  unit: "1",
  sharesOutstanding: "10",
  debt: "0",
  cash: "0",
  revenue,
  ebitda: null,
  ebit: null,
  netIncome: null,
  bookEquity: null,
  freeCashFlow: null,
  source: "test",
});
const peer = (id: string, revenue: string, price: string) => ({ ...company(id, revenue), price, priceCurrency: "AUD" as const, priceDate: "2026-12-17", reason: "Made-up peer" });
const inputs = (): ComparablesInputs => ({
  format: 1,
  target: { ...company(target, "1000"), sharesOutstanding: "100", debt: "300", cash: "100", price: "20", priceCurrency: "AUD", priceDate: "2026-12-17" },
  peers: [peer("p1", "50", "10"), peer("p2", "40", "12"), peer("p3", "80", "8")],
  unavailable: [{ label: "ASX:ZZZ", reason: "No stored price." }],
});

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const ex = await client.query<{ id: string }>("select id from exchanges where code = 'ASX'");
  const r = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) values ($1, 'CMP', 'Comparable Test Ltd', 'stock', 'AUD') returning id`, [ex.rows[0]!.id]);
  target = r.rows[0]!.id;
});

describe("comparables versions repository", () => {
  it("re-runs the maths on save and stores the range, inputs and outputs", async () => {
    const repo = comparablesVersionsRepository(db, ALICE);
    const v = await repo.saveVersion({ securityId: target, asOf: plainDate("2026-12-18"), inputs: inputs(), notes: " First look " });
    expect([v.versionNumber, v.low.toString(), v.mid.toString(), v.high.toString(), v.multiplesUsed, v.notes]).toEqual([1, "13", "18", "23", 1, "First look"]);
    expect(v.inputs.peers.map((p) => p.reason)).toEqual(["Made-up peer", "Made-up peer", "Made-up peer"]);
    const implied = (v.outputs.implied as { multiple: string; mid: string | null }[]).find((i) => i.multiple === "ev_revenue");
    expect(implied?.mid).toBe("18");
    const audit = await client.query("select 1 from audit_log where user_id = $1 and entity_type = 'comparables_versions'", [ALICE]);
    expect(audit.rows).toHaveLength(1);
  });

  it("needs a change summary from version 2 and keeps versions immutable", async () => {
    const repo = comparablesVersionsRepository(db, ALICE);
    await expect(repo.saveVersion({ securityId: target, asOf: plainDate("2026-12-18"), inputs: inputs() })).rejects.toThrow(ComparablesVersionError);
    const v2 = await repo.saveVersion({ securityId: target, asOf: plainDate("2026-12-18"), inputs: inputs(), changeSummary: "New prices" });
    expect(v2.versionNumber).toBe(2);
    expect((await repo.listVersions(target)).map((v) => v.versionNumber)).toEqual([2, 1]);
    await expect(client.query("update comparables_versions set notes = 'x' where id = $1", [v2.id])).rejects.toThrow(/immutable/);
    await expect(client.query("delete from comparables_versions where id = $1", [v2.id])).rejects.toThrow(/immutable/);
  });

  it("refuses a snapshot with no usable multiple or for another company", async () => {
    const repo = comparablesVersionsRepository(db, ALICE);
    const thin = { ...inputs(), peers: inputs().peers.slice(0, 2) };
    await expect(repo.saveVersion({ securityId: target, asOf: plainDate("2026-12-18"), inputs: thin, changeSummary: "x" })).rejects.toThrow(ValuationError);
    await expect(
      repo.saveVersion({ securityId: "00000000-0000-4000-8000-0000000000ff", asOf: plainDate("2026-12-18"), inputs: inputs(), changeSummary: "x" }),
    ).rejects.toThrow(/different company/);
  });

  it("keeps versions private", async () => {
    expect(await comparablesVersionsRepository(db, BOB).listVersions(target)).toEqual([]);
    const seen = await asUser(client, BOB, (tx) => tx.query("select id from comparables_versions"));
    expect(seen.rows).toHaveLength(0);
  });
});
