import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { plainDate, toDecimal } from "@/core/finance";
import { fullSaleTaxShares, loadSaleCheck, portfolioSnapshot, saleText, sellableHoldings } from "@/core/portfolio";
import { createTestDatabase, createUser } from "./test-database";

// Made-up securities, prices and holdings only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const TODAY = plainDate("2027-01-02");
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const ids: Record<string, string> = {};

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('ASX', 'XASX', 'Test ASX', 'AU', 'AUD', 'Australia/Sydney') on conflict do nothing`);
  const secs = await client.query<{ id: string; ticker: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency) select id, t, 'Test ' || t, k::security_type, 'AUD' from exchanges, (values ('SC1', 'stock'), ('SC2', 'stock'), ('SC3', 'stock'), ('SCF', 'etf')) v(t, k) where code = 'ASX' returning id, ticker`,
  );
  for (const r of secs.rows) ids[r.ticker] = r.id;
  await client.query(
    `insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) select v.s::uuid, '2026-12-31', v.c, 'AUD', 'test', 'personal', now() from (values ('${ids.SC1}', 20), ('${ids.SC2}', 20), ('${ids.SCF}', 100)) v(s, c)`,
  );
  const repo = portfolioRepository(db, ALICE);
  const main = await repo.createAccount({ name: "Alice trading", broker: "CommSec", baseCurrency: "AUD" });
  const other = await repo.createAccount({ name: "Alice other", broker: "CommSec", baseCurrency: "AUD" });
  const trade = (accountId: string, type: "buy" | "sell", ticker: string, tradeDate: string, quantity: string, price: string, amount: string) =>
    repo.addTransaction({ accountId, type, tradeDate, currency: "AUD", fees: "0", securityId: ids[ticker]!, quantity, price, amount });
  await trade(main.id, "buy", "SC1", "2024-02-01", "100", "10", "1000");
  await trade(main.id, "buy", "SC1", "2026-03-10", "100", "12", "1200");
  await trade(other.id, "buy", "SC1", "2026-03-10", "10", "12", "120");
  await trade(main.id, "buy", "SCF", "2024-02-01", "60", "100", "6000");
  await trade(main.id, "buy", "SC3", "2026-08-01", "50", "10", "500");
  await trade(other.id, "sell", "SC1", "2026-11-02", "1", "15", "15"); // 15 - 12 = 3 of other gains
  await trade(main.id, "sell", "SC3", "2026-10-01", "10", "9", "90"); // 90 - 100 = a loss of 10
});

const check = async (ticker: string, units: string | null, today = TODAY, user = ALICE) => loadSaleCheck(db, user, ids[ticker]!, units === null ? null : toDecimal(units), today);

describe("sale check (D-201)", () => {
  it("works out the gain, the tax year and the limits", async () => {
    const r = await check("SC1", "150");
    if (r.status !== "checked") throw new Error(r.status);
    // Proceeds 3,000, cost 1,000 + 600, gain 1,400. The year has 3 of other gains and 10 of losses.
    // Before: 0 taxable, 7 unused. After: 1,000 discountable, 403 other less 10 = 393 + 500 = 893.
    // Waiting: 1,400 discountable, 3 other, less 10 = 1,393 halved = 696.50.
    expect([r.account, r.otherAccounts, r.priceDate]).toEqual(["Alice trading", ["Alice other"], "2026-12-31"]);
    expect([r.effect.gain, r.effect.tax!.addedToTaxableGains, r.effect.wait!.lessTaxable].map((v) => v.toFixed(2))).toEqual(["1400.00", "893.00", "196.50"]);
    // SC1 is 4,180 of 10,180 (41%); after it 1,180 of 7,180 (16.4%), under the suggested 20%.
    const text = saleText("SC1", r);
    expect(text.headline).toBe("Selling 150 of 200 SC1 would bring in about $3,000, a gain of $1,400.");
    expect(text.tax.join(" ")).toContain("Losses you already have cover $7 of it. It adds $893 to this tax year's taxable gains.");
    expect(text.wait[0]).toBe("From 2027-03-11, 68 days away, $197 less of it would be taxed at the same price.");
    expect(text.limits[0]).toMatch(/^Largest position: back within your limit \(16\.4%, limit 20%\)/);
    expect(r.unpriced).toEqual(["SC3"]);
  });

  it("says so when it cannot answer, and gives no tax under the 2027 rules", async () => {
    expect(await check("SC2", null)).toEqual({ status: "not-held" });
    expect(await check("SC1", null, TODAY, BOB)).toEqual({ status: "not-held" });
    expect(await check("SC3", null)).toEqual({ status: "no-price" });
    expect(await check("SC1", "201")).toMatchObject({ status: "too-many", account: "Alice trading" });
    await client.query(`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) values ('${ids.SC1}', '2027-07-01', 20, 'AUD', 'test', 'personal', now())`);
    const later = await check("SC1", null, plainDate("2027-07-02"));
    if (later.status !== "checked") throw new Error(later.status);
    expect([later.effect.tax, later.effect.wait]).toEqual([null, null]);
    expect(saleText("SC1", later).tax.at(-1)).toContain("New capital gains rules apply");
    expect((await sellableHoldings(db, ALICE, TODAY)).map((s) => s.ticker)).toEqual(["SC1", "SC3", "SCF"]);
  });

  it("answers through the connector, with the tax at the saved rate", async () => {
    const tool = ORION_TOOLS.find((t) => t.name === "check_sale")!;
    const ctx = { db, userId: ALICE, origin: "https://orion.example", now: new Date("2027-01-02T01:00:00Z") };
    expect(await runTool(tool, ctx, { security: "SC1", units: "150" })).toMatchObject({ ok: true, result: { figures: { addedToTaxableGains: "893.00", taxAtOwnRate: null }, link: "https://orion.example/portfolio/sell?holding=ASX%3ASC1&units=150" } });
    await investmentPolicyRepository(db, ALICE).saveVersion({ goals: "Made-up goals", horizonYears: 10, maxPositionPercent: "20", maxSectorPercent: null, maxSpeculativePercent: null, requiredReturnPercent: null, marginalTaxRatePercent: "40", otherRules: null, changeSummary: "First version" });
    expect(await runTool(tool, ctx, { security: "SC1", units: "150" })).toMatchObject({ ok: true, result: { figures: { taxAtOwnRate: "357.20", waitUntil: { date: "2027-03-11", lessTaxable: "196.50", lessTax: "78.60" } } } });
    // All 209 in both accounts: 1,000 past 12 months, 800 + 72 newer and 3 already made, less 10 of losses: 865 + 500 = 1,365. At 40%: 546 of 4,180.
    const shares = fullSaleTaxShares(await portfolioSnapshot(db, ALICE, TODAY), toDecimal(40));
    expect(shares.get(ids.SC1!)!.times(4180).toFixed(2)).toBe("546.00");
    expect([shares.get(ids.SCF!)!.toString(), shares.has(ids.SC3!)]).toEqual(["0", false]);
    expect(fullSaleTaxShares(await portfolioSnapshot(db, ALICE, TODAY), null).size).toBe(0);
    expect((await runTool(tool, ctx, { security: "SC1", units: "500" })).ok).toBe(false);
    expect((await runTool(tool, ctx, { security: "SC2" })).ok).toBe(false);
  });
});
