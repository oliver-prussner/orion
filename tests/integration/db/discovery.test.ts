import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { plainDate, toDecimal } from "@/core/finance";
import { parseCriterion } from "@/core/research/discovery";
import { loadDiscovery } from "@/modules/research/services/discovery";
import { createTestDatabase, createUser } from "./test-database";

// Made-up securities and figures; real holdings never go in the repository.
const ALICE = "00000000-0000-4000-8000-00000000000a";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const ids: Record<string, string> = {};
const today = plainDate("2026-12-19");

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  for (const code of ["DVA", "DVB", "DVC"]) {
    const r = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, $1, 'Made-up', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`, [code]);
    ids[code] = r.rows[0]!.id;
  }
  const list = await watchlistsRepository(db, ALICE).createWatchlist({ name: "Made-up ideas" });
  await watchlistsRepository(db, ALICE).addItem({ watchlistId: list.id, securityId: ids.DVA! });

  // Annual statements for DVB (gross margin 60%) and DVC (30%).
  const year = (end: string, revenue: string, cost: string) => {
    const base = { fiscalPeriod: `FY${end.slice(0, 4)}`, periodStart: plainDate(`${Number(end.slice(0, 4)) - 1}-07-01`), periodEnd: plainDate(end), periodLength: "annual" as const, accountingStandard: "ifrs" as const, currency: "AUD" as const, unit: toDecimal(1) };
    return [{ ...base, type: "income" as const, lineItems: [{ label: "Revenue", code: "revenue", value: toDecimal(revenue) }, { label: "Cost", code: "cost_of_revenue", value: toDecimal(cost) }] }];
  };
  const source = { provider: "test" as never, licence: "personal" as const, retrievedAt: new Date("2026-12-18T00:00:00Z") };
  await financialStatementsRepository(db).upsert(ids.DVB!, [...year("2024-06-30", "900", "400"), ...year("2025-06-30", "1000", "400")], source);
  await financialStatementsRepository(db).upsert(ids.DVC!, year("2025-06-30", "1000", "700"), source);
});

describe("loadDiscovery", () => {
  it("puts watched securities in monitored and the rest in the universe", async () => {
    const d = await loadDiscovery(db, ALICE, today, []);
    const tier = Object.fromEntries(d.entries.filter((e) => e.security.ticker.startsWith("DV")).map((e) => [e.security.ticker, e.coverage.tier]));
    expect(tier).toEqual({ DVA: "monitored", DVB: "universe", DVC: "universe" });
    expect(d.screen).toBeNull();
    expect(d.truncated).toBe(false);
  });

  it("screens on the latest year's ratios and says why a value is missing", async () => {
    const d = await loadDiscovery(db, ALICE, today, [parseCriterion("gross_margin:at_least:0.5")]);
    const byTicker = new Map(d.entries.map((e) => [e.security.id, e.security.ticker]));
    const results = d.screen!.filter((r) => byTicker.get(r.securityId)!.startsWith("DV"));
    expect(results.map((r) => [byTicker.get(r.securityId), r.passedAll])).toEqual([
      ["DVB", true],
      ["DVA", false],
      ["DVC", false],
    ]);
    expect(results[0]!.results[0]!.value).toEqual({ value: toDecimal("0.6"), note: "FY2025" });
    expect(results[1]!.results[0]!.value).toEqual({ value: null, reason: "No annual statements stored" });
  });

  it("explains a missing valuation for valuation fields", async () => {
    const d = await loadDiscovery(db, ALICE, today, [parseCriterion("valuation_gap:at_least:0.2")]);
    const row = d.screen!.find((r) => r.securityId === ids.DVA)!;
    expect(row.results[0]!.value).toEqual({ value: null, reason: "No valuation" });
  });

  it("leaves out loan pools and funds, and says how many, unless ollie follows them", async () => {
    for (const [code, name] of [["DVX", "MADE-UP SERIES 2026-1 TRUST"], ["DVY", "Made-up Index Etf"], ["DVZ", "MADE-UP PROPERTY TRUST"]] as const) {
      const r = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, $1, $2, 'stock', 'AUD' from exchanges where code = 'ASX' returning id`, [code, name]);
      ids[code] = r.rows[0]!.id;
    }
    const shown = async () => {
      const d = await loadDiscovery(db, ALICE, today, []);
      return { codes: d.entries.map((e) => e.security.ticker).filter((t) => /^DV[XYZ]$/.test(t)), leftOut: Object.fromEntries(d.leftOut) };
    };
    expect(await shown()).toEqual({ codes: ["DVZ"], leftOut: { loan_pool: 1, fund: 1 } });
    const [list] = await watchlistsRepository(db, ALICE).listWatchlists();
    await watchlistsRepository(db, ALICE).addItem({ watchlistId: list!.id, securityId: ids.DVY! });
    expect(await shown()).toEqual({ codes: ["DVY", "DVZ"], leftOut: { loan_pool: 1 } });
  });
});
