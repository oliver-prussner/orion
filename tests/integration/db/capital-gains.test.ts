import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { plainDate } from "@/core/finance";
import { loadCapitalGains } from "@/core/portfolio";
import { createTestDatabase, createUser } from "./test-database";

// Made-up accounts, security and price only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let sec: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney')`);
  sec = (await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'CGT', 'Test', 'stock', 'AUD' from exchanges returning id`)).rows[0]!.id;
  await client.query(`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) values ($1, '2026-12-18', '14', 'AUD', 'a', 'personal', now())`, [sec]);
  const repo = portfolioRepository(db, ALICE);
  const trade = (accountId: string, t: Record<string, string>) => ({ accountId, currency: "AUD", fees: "0", securityId: sec, ...t }) as Parameters<typeof repo.addTransaction>[0];
  // One account: 100 bought in January 2024, 50 sold in March 2025 for 12 (a 100 gain, held 14 months).
  const a = (await repo.createAccount({ name: "One", broker: "CommSec", baseCurrency: "AUD" })).id;
  await repo.addTransaction(trade(a, { type: "buy", tradeDate: "2024-01-10", quantity: "100", price: "10", amount: "1000" }));
  await repo.addTransaction(trade(a, { type: "sell", tradeDate: "2025-03-01", quantity: "50", price: "12", amount: "600" }));
  // Another account: 10 bought in October 2025, all sold in December 2025 at a 30 loss; 20 bought on 20 January 2026, still held.
  const b = (await repo.createAccount({ name: "Two", broker: "CommSec", baseCurrency: "AUD" })).id;
  await repo.addTransaction(trade(b, { type: "buy", tradeDate: "2025-10-01", quantity: "10", price: "13", amount: "130" }));
  await repo.addTransaction(trade(b, { type: "sell", tradeDate: "2025-12-01", quantity: "10", price: "10", amount: "100" }));
  await repo.addTransaction(trade(b, { type: "buy", tradeDate: "2026-01-20", quantity: "20", price: "11", amount: "220" }));
});

describe("loadCapitalGains", () => {
  it("combines accounts, carries losses forward, and flags parcels nearing 12 months (hand-worked)", async () => {
    const { summaries } = await loadCapitalGains(db, ALICE, plainDate("2026-12-20"));
    expect(summaries.map((s) => s.accountNames)).toEqual([["One", "Two"]]);
    const s = summaries[0]!.summary;
    expect(s.years.map((y) => [y.financialYear, y.discountableGains.toFixed(2), y.losses.toFixed(2), y.netCapitalGain.toFixed(2), y.lossesCarriedForward.toFixed(2)])).toEqual([
      [2025, "100.00", "0.00", "50.00", "0.00"],
      // The 30 loss in FY2026 has no gain to use it on, so it carries forward.
      [2026, "0.00", "30.00", "0.00", "30.00"],
      [2027, "0.00", "0.00", "0.00", "30.00"],
    ]);
    // Bought 2026-01-20: qualifies from 2027-01-21. 20 x 14 - 220 = 60.
    expect(s.nearingDiscount.map((p) => [p.eligibleOn, p.daysToGo, p.unrealisedGain!.toFixed(2)])).toEqual([["2027-01-21", 32, "60.00"]]);
  });

  it("never reads another user's accounts", async () => {
    const { summaries } = await loadCapitalGains(db, BOB, plainDate("2026-12-20"));
    expect(summaries).toEqual([]);
  });
});
