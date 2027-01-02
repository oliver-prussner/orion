import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { portfolioRepository, type NewTransaction } from "@/core/db/repositories/portfolio";
import { plainDate, toDecimal } from "@/core/finance";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { accountPerformance, accountPerformanceReport, MARKET_FUNDS, marketBenchmarks, toLedgerEvents, tradeResults } from "@/core/portfolio";
import { PICK_BENCHMARKS } from "@/core/research/picks";
import { createTestDatabase, createUser } from "./test-database";

// Made-up account, security, prices and rates only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let aud: string;
let usd: string;
let accountId: string;
let usdAccountId: string;

async function close(securityId: string, date: string, value: string, currency = "AUD") {
  await client.query(
    `insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) values ($1, $2, $3, $4, 'a', 'personal', now())`,
    [securityId, date, value, currency],
  );
}

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney')`);
  const secs = await client.query<{ id: string; ticker: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select id, t, 'Test ' || t, 'stock', c from exchanges, (values ('PA1', 'AUD'), ('PU2', 'USD')) v(t, c) returning id, ticker`,
  );
  const byTicker = new Map(secs.rows.map((r) => [r.ticker, r.id]));
  aud = byTicker.get("PA1")!;
  usd = byTicker.get("PU2")!;

  // PA1: bought 100 at 10 (+10 brokerage) on 1 July; closes 10.10, then a Friday close carried over the weekend, then 11.
  await close(aud, "2026-07-01", "10.10");
  await close(aud, "2026-07-03", "10.50");
  await close(aud, "2026-07-06", "11");
  // PU2: 10 bought at 50 USD (fx 0.5: 1,000 AUD) on 1 July, closes at 55 USD on 6 July with AUD/USD 0.55.
  await close(usd, "2026-07-01", "50", "USD");
  await close(usd, "2026-07-06", "55", "USD");
  await client.query(
    `insert into fx_rates_daily (base, quote, date, rate, provider, licence, retrieved_at) values
       ('AUD', 'USD', '2026-06-30', '0.50', 'rba', 'personal', now()),
       ('AUD', 'USD', '2026-07-06', '0.55', 'rba', 'personal', now())`,
  );

  const trade = (account: string, t: Partial<NewTransaction>): NewTransaction => ({ accountId: account, type: "buy", tradeDate: "2026-07-01", currency: "AUD", fees: "0", ...t });
  const repo = portfolioRepository(db, ALICE);
  accountId = (await repo.createAccount({ name: "AUD", broker: "CommSec", baseCurrency: "AUD" })).id;
  await repo.addTransaction(trade(accountId, { securityId: aud, quantity: "100", price: "10", amount: "1000", fees: "10" }));
  usdAccountId = (await repo.createAccount({ name: "US", broker: "CommSec", baseCurrency: "AUD" })).id;
  await repo.addTransaction(trade(usdAccountId, { securityId: usd, quantity: "10", price: "50", amount: "500", currency: "USD", fxRate: "2" }));
});

describe("accountPerformance", () => {
  it("values every day at the last close and measures the return (hand-worked)", async () => {
    const outcome = await accountPerformance(db, ALICE, accountId, plainDate("2026-07-06"));
    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") return;
    // Money in 1,010 on 1 July; worth 1,100 on 6 July. Gain 90; TWR = 1,100 / 1,010 - 1.
    expect(outcome.result.from).toBe("2026-06-30");
    expect(outcome.result.netFlows.toFixed(2)).toBe("1010.00");
    expect(outcome.result.endValue.toFixed(2)).toBe("1100.00");
    expect(outcome.result.gain.toFixed(2)).toBe("90.00");
    expect(outcome.result.timeWeighted.toFixed(6)).toBe("0.089109");
  });

  it("converts foreign closes at the day's rate", async () => {
    const outcome = await accountPerformance(db, ALICE, usdAccountId, plainDate("2026-07-06"));
    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") return;
    // 10 x 55 USD / 0.55 = 1,000 AUD; paid 500 USD x 2 = 1,000 AUD. No gain.
    expect(outcome.result.endValue.toFixed(2)).toBe("1000.00");
    expect(outcome.result.gain.abs().toFixed(6)).toBe("0.000000");
  });

  it("refuses when a day has no price", async () => {
    const outcome = await accountPerformance(db, ALICE, accountId, plainDate("2026-08-01"));
    expect(outcome.status).toBe("missing_prices");
  });

  it("leaves a holding with a stale price out and measures the rest (#246, hand-worked)", async () => {
    // A third security, priced only on 1 July, bought into a new account beside PA1. By 20 July (beyond the
    // 14-day look-back) it has no usable price; PA1 is last priced 11 on 6 July, also stale by then.
    const repo = portfolioRepository(db, ALICE);
    const stale = (
      await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'PS3', 'Test PS3', 'stock', 'AUD' from exchanges where code = 'TST' returning id`)
    ).rows[0]!.id;
    await close(stale, "2026-07-01", "2");
    const mixed = (await repo.createAccount({ name: "Mixed", broker: "CommSec", baseCurrency: "AUD" })).id;
    await repo.addTransaction({ accountId: mixed, type: "buy", tradeDate: "2026-07-01", currency: "AUD", fees: "10", securityId: aud, quantity: "100", price: "10", amount: "1000" });
    await repo.addTransaction({ accountId: mixed, type: "buy", tradeDate: "2026-07-01", currency: "AUD", fees: "0", securityId: stale, quantity: "50", price: "2", amount: "100" });
    await close(aud, "2026-07-14", "12");

    // On 15 July PS3's 1 July close is 14 days old (still used); on 16 July it is not.
    const outcome = await accountPerformance(db, ALICE, mixed, plainDate("2026-07-16"));
    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") return;
    expect(outcome.result.excluded).toEqual([{ securityId: stale, reason: "stale_price", lastPriceOn: "2026-07-01", detail: "No price since 2026-07-01." }]);
    // PA1 only: 1,010 in, worth 100 x 12 = 1,200.
    expect([outcome.result.netFlows.toFixed(2), outcome.result.endValue.toFixed(2), outcome.result.gain.toFixed(2)]).toEqual(["1010.00", "1200.00", "190.00"]);
  });

  it("prices shares that only came from a takeover (hand-worked)", async () => {
    const repo = portfolioRepository(db, ALICE);
    const ids = (
      await client.query<{ id: string; ticker: string }>(
        `insert into securities (exchange_id, ticker, name, type, currency) select id, t, 'Test ' || t, 'stock', 'AUD' from exchanges, (values ('PT4'), ('PT5')) v(t) where code = 'TST' returning id, ticker`,
      )
    ).rows;
    const [old, bidder] = ["PT4", "PT5"].map((t) => ids.find((r) => r.ticker === t)!.id) as [string, string];
    await close(old, "2026-07-01", "10");
    await close(bidder, "2026-07-03", "21");
    await close(bidder, "2026-07-06", "24");
    const account = (await repo.createAccount({ name: "Takeover", broker: "CommSec", baseCurrency: "AUD" })).id;
    await repo.addTransaction({ accountId: account, type: "buy", tradeDate: "2026-07-01", currency: "AUD", fees: "0", securityId: old, quantity: "100", price: "10", amount: "1000" });
    await repo.addTransaction({ accountId: account, type: "takeover", tradeDate: "2026-07-03", currency: "AUD", fees: "0", securityId: old, quantity: "100", relatedSecurityId: bidder, relatedQuantity: "50" });
    const outcome = await accountPerformance(db, ALICE, account, plainDate("2026-07-06"));
    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") return;
    // 1,000 in; 50 new shares at 24 = 1,200.
    expect([outcome.result.netFlows.toFixed(2), outcome.result.endValue.toFixed(2), outcome.result.gain.toFixed(2)]).toEqual(["1000.00", "1200.00", "200.00"]);
    expect(outcome.result.excluded).toEqual([]);
  });

  it("never reads another user's account", async () => {
    await expect(accountPerformance(db, BOB, accountId, plainDate("2026-07-06"))).rejects.toThrow(/not found/);
  });
});

describe("accountPerformanceReport", () => {
  it("splits the gain by holding and compares it with the benchmark (hand-worked)", async () => {
    const repo = portfolioRepository(db, ALICE);
    const bmk = (
      await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'PB9', 'Test fund', 'etf', 'AUD' from exchanges where code = 'TST' returning id`)
    ).rows[0]!.id;
    await close(bmk, "2026-06-30", "100");
    await close(bmk, "2026-07-06", "105");
    const id = (await repo.createAccount({ name: "Attributed", broker: "CommSec", baseCurrency: "AUD" })).id;
    await repo.addTransaction({ accountId: id, type: "buy", tradeDate: "2026-07-01", currency: "AUD", fees: "10", securityId: aud, quantity: "100", price: "10", amount: "1000" });
    await repo.setBenchmark(id, bmk);
    await sectorsRepository(db, ALICE).set(aud, "Materials");

    const report = await accountPerformanceReport(db, ALICE, id, plainDate("2026-07-06"), { benchmarkLabel: "fund" });
    expect(report.performance.status).toBe("ok");
    const a = report.attribution!;
    // 1,010 in on 1 July, worth 1,100 on 6 July: gain 90 = price 100 - brokerage 10.
    expect([a.gain, a.price, a.currency, a.dividends, a.fees].map((x) => x.toFixed(2))).toEqual(["90.00", "100.00", "0.00", "0.00", "10.00"]);
    // Average money in: 1,010 x 5 of 6 days = 841.67; 90 / 841.67 = 10.69%. The same 1,010 in the fund would have made 50.50; (90 - 50.5) / 841.67 = 4.69%.
    expect(a.return!.toFixed(6)).toBe("0.106931");
    expect(a.sectors.map((s) => s.sector)).toEqual(["Materials"]);
    const fund = a.benchmarks[0]!;
    expect([fund.label, fund.benchmarkReturn!.toFixed(4), fund.excess!.toFixed(6)]).toEqual(["fund", "0.0500", "0.046931"]);
    expect(fund.selectionByHolding.get(aud)!.toFixed(6)).toBe("0.046931");

    // A dividend counts only once the fund's dividends are known to be read for the whole period (D-121).
    const compared = async () => {
      const b = (await accountPerformanceReport(db, ALICE, id, plainDate("2026-07-06"), {})).attribution!.benchmarks[0]!;
      return [b.withDividends, b.benchmarkReturn!.toFixed(4)];
    };
    await corporateActionsRepository(db).upsert(bmk, [{ type: "dividend", exDate: plainDate("2026-07-02"), payDate: null, amount: toDecimal("2.1"), currency: "AUD", frankingPercent: null }], { provider: "eodhd", licence: "personal", retrievedAt: new Date() });
    expect(await compared()).toEqual([false, "0.0500"]);
    expect((await corporateActionsRepository(db).syncTargets("eodhd")).find((t) => t.securityId === bmk)).toMatchObject({ firstTradeDate: "2026-06-30", traded: false });
    const read = async (from: string, day: string) => {
      const job = await client.query<{ id: string }>("insert into jobs (type, payload, status) values ('sync-corporate-actions', $1, 'succeeded') returning id", [{ day }]);
      await client.query("insert into job_steps (job_id, step_key, result) values ($1, $2, $3)", [job.rows[0]!.id, bmk, { status: "stored", from }]);
    };
    await read("2026-07-03", "2026-07-05");
    expect(await compared()).toEqual([false, "0.0500"]);
    await read("2026-06-30", "2026-07-05");
    // No close on 2 July, so 2.1 goes in at 105 on 6 July: 105 x (1 + 2.1 / 105) = 107.1.
    expect(await compared()).toEqual([true, "0.0710"]);
  });

  it("shows what exchange-rate moves did to a foreign holding (hand-worked)", async () => {
    const report = await accountPerformanceReport(db, ALICE, usdAccountId, plainDate("2026-07-06"));
    const a = report.attribution!;
    // US$50 -> US$55 on 10 units at A$2 a dollar is +A$100; the dollar then fell to A$1.818, -A$100. No gain.
    expect([a.gain, a.price, a.currency].map((x) => x.abs().toFixed(2))).toEqual(["0.00", "100.00", "100.00"]);
    expect(a.currency.isNegative()).toBe(true);
    expect(a.benchmarks).toEqual([]);
  });
});

describe("marketBenchmarks", () => {
  it("compares with the ASX 200 first, then the S&P 500, leaving out a fund Orion does not know", async () => {
    await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('ASX', 'XASX', 'ASX', 'AU', 'AUD', 'Australia/Sydney') on conflict do nothing`);
    const add = (ticker: string) =>
      client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, $1, 'Test fund', 'etf', 'AUD' from exchanges where code = 'ASX' returning id`, [ticker]);
    const us = (await add("IVV")).rows[0]!.id;
    expect(await marketBenchmarks(db)).toEqual([{ label: "S&P 500 in AUD (IVV)", securityId: us }]);
    const au = (await add("STW")).rows[0]!.id;
    await close(au, "2026-06-30", "70");
    await close(au, "2026-07-06", "73.5");
    const report = await accountPerformanceReport(db, ALICE, accountId, plainDate("2026-07-06"), { extraBenchmarks: await marketBenchmarks(db) });
    // 73.5 / 70 - 1 = 5%; the S&P 500 fund has no price stored.
    expect(report.attribution!.benchmarks.map((b) => [b.label, b.benchmarkReturn?.toFixed(4) ?? null])).toEqual([["ASX 200 (STW)", "0.0500"], ["S&P 500 in AUD (IVV)", null]]);
  });

  it("judges each trade against the fund from its own day (hand-worked)", async () => {
    const repo = portfolioRepository(db, ALICE);
    const fund = (await marketBenchmarks(db))[0]!;
    const account = await repo.createAccount({ name: "Judged", broker: "CommSec", baseCurrency: "AUD" });
    const add = (t: Partial<NewTransaction>) => repo.addTransaction({ accountId: account.id, type: "buy", tradeDate: "2026-07-01", currency: "AUD", fees: "0", ...t });
    // One order in two parts: 100 shares for 1,010 with brokerage.
    await add({ securityId: aud, quantity: "60", price: "10", amount: "600", fees: "10" });
    await add({ securityId: aud, quantity: "40", price: "10", amount: "400" });
    await add({ type: "sell", tradeDate: "2026-07-03", securityId: aud, quantity: "50", price: "10.5", amount: "525", fees: "10" });
    await add({ securityId: usd, quantity: "10", price: "50", amount: "500", currency: "USD", fxRate: "2" });
    const results = await tradeResults(db, account, toLedgerEvents(await repo.listTransactions(account.id)), plainDate("2026-07-06"), fund);
    const row = (r: (typeof results)[number]) => [r.side, r.money.toFixed(2), ...(r.result.status === "measured" ? [r.result.shares.toDecimalPlaces(4).plus(0).toNumber().toFixed(4).replace("-0.0000", "0.0000"), r.result.index.toFixed(4), r.result.ahead.toFixed(2)] : [r.result.why])];
    expect(results[0]!.date).toBe("2026-07-03");
    // Sold at 10.30 after brokerage, then 11: +6.80% against the fund's 5% (70 to 73.5), so the sale cost 515 x 1.80% = 9.25.
    expect(row(results[0]!)).toEqual(["sell", "515.00", "0.0680", "0.0500", "-9.25"]);
    // 10.10 a share to 11 is 8.91%, 3.91 points ahead on 1,010 = 39.50.
    expect(row(results.find((r) => r.securityId === aud && r.side === "buy")!)).toEqual(["buy", "1010.00", "0.0891", "0.0500", "39.50"]);
    // US$50 at A$2 to US$55 at A$1.818: no gain, 5% behind on 1,000.
    expect(row(results.find((r) => r.securityId === usd)!)).toEqual(["buy", "1000.00", "0.0000", "0.0500", "-50.00"]);
  });

  it("uses the same ASX fund as Orion's picks", () => {
    expect(PICK_BENCHMARKS.ASX).toMatchObject(MARKET_FUNDS[0]);
  });
});
