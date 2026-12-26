import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { plainDate } from "@/core/finance";
import { loadIncome, loadMissingDividends, recentlyRecordedDividends, recordMissingDividends } from "@/core/portfolio";
import { createTestDatabase, createUser } from "./test-database";

// Made-up account, security, price and dividends only.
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
  sec = (await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'INC', 'Test', 'stock', 'AUD' from exchanges returning id`)).rows[0]!.id;
  await client.query(`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) values ($1, '2026-12-18', '20', 'AUD', 'a', 'personal', now())`, [sec]);
  // Provider history: 40c 70% franked in March 2026; 45c declared for 2027-03, close to that date, so it replaces the estimate.
  // 30c in September 2026 has no declared successor, so it is repeated as an estimate.
  await client.query(
    `insert into corporate_actions (security_id, type, ex_date, pay_date, amount, currency, franking_percent, provider, licence, retrieved_at) values
       ($1, 'dividend', '2026-03-02', '2026-03-25', '0.40', 'AUD', 70, 'eodhd', 'personal', now()),
       ($1, 'dividend', '2026-09-01', '2026-09-22', '0.30', 'AUD', 100, 'eodhd', 'personal', now()),
       ($1, 'dividend', '2027-03-01', '2027-03-24', '0.45', 'AUD', 100, 'eodhd', 'personal', now())`,
    [sec],
  );
  const repo = portfolioRepository(db, ALICE);
  const account = (await repo.createAccount({ name: "Income", broker: "CommSec", baseCurrency: "AUD" })).id;
  await repo.addTransaction({ accountId: account, type: "buy", tradeDate: "2026-01-05", currency: "AUD", fees: "0", securityId: sec, quantity: "1000", price: "15", amount: "15000" });
  await repo.addTransaction({ accountId: account, type: "dividend", tradeDate: "2026-09-22", currency: "AUD", fees: "0", securityId: sec, amount: "300", frankingCredit: "128.57" });
});

describe("loadIncome", () => {
  it("reads the ledger, stored dividends and today's price (hand-worked)", async () => {
    const { views } = await loadIncome(db, ALICE, plainDate("2026-12-20"));
    expect(views).toHaveLength(1);
    const v = views[0]!.view;
    expect([v.received.cash.toFixed(2), v.received.franking.toFixed(2)]).toEqual(["300.00", "128.57"]);
    // Declared 0.45 x 1,000 = 450 (franking 192.86); estimate 0.30 x 1,000 = 300 (franking 128.57). Value 20,000; cost 15,000.
    expect(v.payments.map((p) => [p.payDate, p.basis, p.cash.toFixed(2), p.frankingCredit.toFixed(2)])).toEqual([
      ["2027-03-24", "declared", "450.00", "192.86"],
      ["2027-09-22", "estimate", "300.00", "128.57"],
    ]);
    expect([v.yield, v.grossedUpYield, v.yieldOnCost].map((x) => x!.toFixed(4))).toEqual(["0.0375", "0.0536", "0.0500"]);
  });

  it("never reads another user's accounts", async () => {
    const { views, snapshot } = await loadIncome(db, BOB, plainDate("2026-12-20"));
    expect(snapshot.accounts).toEqual([]);
    expect(views).toEqual([]);
  });
});

describe("missing dividends", () => {
  const today = plainDate("2026-12-20");

  it("lists what was paid on shares held, worked out by hand, and records only what was chosen, once", async () => {
    // March: 1,000 units x 0.40 = 400.00, 70% franked: 400 x 0.7 x 30/70 = 120.00. September is already in the ledger.
    const [march, ...rest] = await loadMissingDividends(db, ALICE, today);
    expect(rest).toEqual([]);
    expect([march!.ticker, march!.exDate, march!.payDate, march!.units.toFixed(), march!.cash.toFixed(2), march!.frankingCredit!.toFixed(2)]).toEqual(["INC", "2026-03-02", "2026-03-25", "1000", "400.00", "120.00"]);

    expect(await recordMissingDividends(db, BOB, today, [march!.key])).toBe(0); // never another user's
    expect(await recordMissingDividends(db, ALICE, today, ["something-else"])).toBe(0);
    expect(await recordMissingDividends(db, ALICE, today, [march!.key])).toBe(1);
    expect(await recordMissingDividends(db, ALICE, today, [march!.key])).toBe(0); // pressed twice
    expect(await loadMissingDividends(db, ALICE, today)).toEqual([]);

    const { views, snapshot } = await loadIncome(db, ALICE, today);
    expect([views[0]!.view.received.cash.toFixed(2), views[0]!.view.received.franking.toFixed(2)]).toEqual(["700.00", "248.57"]);
    const recorded = await recentlyRecordedDividends(db, ALICE, snapshot, new Date(Date.now() - 60_000));
    expect([recorded.count, recorded.cash.map((c) => `${c.currency} ${c.amount.toFixed(2)}`)]).toEqual([1, ["AUD 400.00"]]);
    const row = await client.query<{ trade_date: string; notes: string }>(`select trade_date::text, notes from transactions where external_reference like 'dividend:%'`);
    expect(row.rows).toEqual([{ trade_date: "2026-03-25", notes: "Worked out by Orion: 1000 units x AUD 0.4 a share (EODHD). Not from a dividend statement." }]);
    const audit = await client.query<{ context: string }>(`select context from audit_log where context = 'missing dividends'`);
    expect(audit.rows).toHaveLength(1);
  });
});
