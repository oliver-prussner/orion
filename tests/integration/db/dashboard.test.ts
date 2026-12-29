import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { portfolioRepository, type NewTransaction } from "@/core/db/repositories/portfolio";
import { fxRatesRepository } from "@/core/db/repositories/fx-rates";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { currency, plainDate } from "@/core/finance";
import { portfolioSnapshot } from "@/core/portfolio";
import { loadDashboard } from "@/modules/dashboard/services/load-dashboard";
import { createTestDatabase, createUser } from "./test-database";

// Made-up accounts, securities, prices and rates only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const AS_OF = plainDate("2026-12-16");
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let s1: string; // AUD, two closes, two providers on the latest day
let s2: string; // priced in USD
let s3: string; // never priced, partly sold
let s4: string; // stale price

async function close(securityId: string, date: string, value: string, currency = "AUD", provider = "a", retrievedAt = "2026-12-15T10:00:00Z") {
  await client.query(
    `insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) values ($1, $2, $3, $4, $5, 'personal', $6)`,
    [securityId, date, value, currency, provider, retrievedAt],
  );
}

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney')`);
  const secs = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select id, t, 'Test ' || t, 'stock', c from exchanges, (values ('DA1', 'AUD'), ('DU2', 'USD'), ('DN3', 'AUD'), ('DS4', 'AUD')) v(t, c) order by t returning id, ticker`,
  );
  const byTicker = new Map((secs.rows as unknown as { id: string; ticker: string }[]).map((r) => [r.ticker, r.id]));
  [s1, s2, s3, s4] = ["DA1", "DU2", "DN3", "DS4"].map((t) => byTicker.get(t)!) as [string, string, string, string];

  await close(s1, "2026-12-14", "11");
  await close(s1, "2026-12-15", "12");
  await close(s1, "2026-12-15", "12.50", "AUD", "b", "2026-12-15T11:00:00Z"); // retrieved later: wins
  await close(s1, "2026-12-17", "99"); // after the as-of date: ignored
  await close(s2, "2026-12-15", "40", "USD");
  await close(s4, "2026-12-08", "12");
  await client.query(
    `insert into fx_rates_daily (base, quote, date, rate, provider, licence, retrieved_at) values
       ('AUD', 'USD', '2026-12-12', '0.70', 'rba', 'personal', '2026-12-12T08:00:00Z'),
       ('AUD', 'USD', '2026-12-15', '0.64', 'rba', 'personal', '2026-12-15T08:00:00Z')`,
  );

  const trade = (accountId: string, t: Partial<NewTransaction>): NewTransaction => ({ accountId, type: "buy", tradeDate: "2026-07-01", currency: "AUD", fees: "0", ...t });
  const alice = portfolioRepository(db, ALICE);
  const a = await alice.createAccount({ name: "Alice trading", broker: "CommSec", baseCurrency: "AUD" });
  await alice.addTransaction(trade(a.id, { securityId: s1, quantity: "100", price: "10", amount: "1000", fees: "10" }));
  await alice.addTransaction(trade(a.id, { tradeDate: "2026-07-02", securityId: s2, quantity: "10", price: "50", amount: "500" }));
  await alice.addTransaction(trade(a.id, { tradeDate: "2026-07-03", securityId: s3, quantity: "20", price: "10", amount: "200" }));
  await alice.addTransaction(trade(a.id, { type: "sell", tradeDate: "2026-08-01", securityId: s3, quantity: "10", price: "15", amount: "150" }));
  await alice.addTransaction(trade(a.id, { tradeDate: "2026-07-04", securityId: s4, quantity: "1", price: "10", amount: "10" }));

  const bob = portfolioRepository(db, BOB);
  const b = await bob.createAccount({ name: "Bob account", broker: "CommSec", baseCurrency: "AUD" });
  await bob.addTransaction(trade(b.id, { securityId: s1, quantity: "5", price: "10", amount: "50" }));
});

describe("fx rates repository", () => {
  it("returns the latest rate per pair on or before a date", async () => {
    const fx = fxRatesRepository(db);
    expect((await fx.latestRates(currency("AUD"), plainDate("2026-12-16"))).map((r) => [r.date, r.rate])).toEqual([["2026-12-15", "0.64"]]);
    expect((await fx.latestRates(currency("AUD"), plainDate("2026-12-13"))).map((r) => r.rate)).toEqual(["0.70"]);
    expect(await fx.latestRates(currency("NZD"), plainDate("2026-12-16"))).toEqual([]);
  });
});

describe("portfolio snapshot", () => {
  it("values one user's holdings at the latest closes and keeps unpriced ones apart (hand-worked)", async () => {
    const snap = await portfolioSnapshot(db, ALICE, AS_OF);
    expect(snap.accounts.map((a) => a.account.name)).toEqual(["Alice trading"]); // never Bob's
    const [account] = snap.accounts;
    const value = (id: string) => account!.valuation!.holdings.find((h) => h.securityId === id)!;
    expect(value(s1).marketValue!.toFixed(2)).toBe("1250.00"); // 100 x 12.50
    expect(value(s2).marketValue!.toFixed(2)).toBe("625.00"); // 10 x US$40 / 0.64
    expect(value(s3).marketValue).toBeNull();
    expect(value(s4).marketValue!.toFixed(2)).toBe("12.00");

    const s = account!.summary!;
    expect([s.holdings, s.priced]).toEqual([4, 3]);
    expect(s.pricedValue.toFixed(2)).toBe("1887.00"); // 1,250 + 625 + 12
    expect(s.pricedCostBase.toFixed(2)).toBe("1520.00"); // 1,010 + 500 + 10
    expect(s.unrealisedGain.toFixed(2)).toBe("367.00");
    expect(s.unpricedCostBase.toFixed(2)).toBe("100.00"); // 10 DN3 units left at 10
    expect(account!.weights[0]!.securityId).toBe(s1);
  });

  it("reports the transaction a ledger stops at instead of failing", async () => {
    const repo = portfolioRepository(db, BOB);
    const broken = await repo.createAccount({ name: "Bob broken", broker: "CommSec", baseCurrency: "AUD" });
    await repo.addTransaction({ accountId: broken.id, type: "sell", tradeDate: "2026-09-01", currency: "AUD", fees: "0", securityId: s2, quantity: "3", price: "1", amount: "3" });
    const snap = await portfolioSnapshot(db, BOB, AS_OF);
    const bad = snap.accounts.find((a) => a.account.id === broken.id)!;
    expect(bad.summary).toBeNull();
    expect(bad.problem!.transaction!.type).toBe("sell");
    expect(snap.accounts.find((a) => a.account.name === "Bob account")!.summary!.priced).toBe(1);
  });
});

describe("dashboard data", () => {
  it("totals the portfolio and flags what needs attention", async () => {
    const lists = watchlistsRepository(db, ALICE);
    const list = await lists.createWatchlist({ name: "Ideas" });
    await lists.addItem({ watchlistId: list.id, securityId: s1, addedOn: "2026-12-14" });
    await lists.addItem({ watchlistId: list.id, securityId: s3 });

    const data = await loadDashboard(db, ALICE, AS_OF);
    expect(data.totals).toHaveLength(1);
    expect(data.totals[0]!.summary.pricedValue.toFixed(2)).toBe("1887.00");
    expect(data.totals[0]!.week).toBeNull(); // DN3 has no price, so a change would be partial

    // No policy saved, so Orion's suggested one (largest position 20%) is checked: the priced holdings break it.
    expect(data.attention.map((a) => a.kind)).toEqual(["policy", "no-price", "stale-price"]);
    expect(data.attention[0]!.detail).toMatch(/^Largest position: .*%, over the 20% limit \(.*\) \(Orion's suggested policy\)\.$/);
    expect(data.attention[1]!.title).toContain("DN3");
    expect(data.attention[2]!).toMatchObject({ title: "DS4's price has stopped updating", detail: "The last one is from 8 Dec, 8 days ago." });

    // The buy price works back from the latest valuation's expected return; without probabilities there is none.
    expect(data.followed).toBe(4);
    expect(data.buyPrices).toEqual([]);

    expect(data.waitingScores).toBe(0);
    await client.query(
      `insert into score_drafts (user_id, security_id, kind, template_id, judgements, metrics, source, status, decided_at)
       values ($1, $2, 'opportunity', 'opportunity', '{}', '{}', 'test', 'pending', null), ($1, $2, 'opportunity', 'opportunity', '{}', '{}', 'test', 'discarded', now()),
              ($1, $2, 'quality', 'quality-standard', '{}', '{}', 'test', 'pending', null)`,
      [ALICE, s1],
    );
    expect((await loadDashboard(db, ALICE, AS_OF)).waitingScores).toBe(1); // pending opportunity proposals only
    expect((await loadDashboard(db, BOB, AS_OF)).waitingScores).toBe(0);
  });

  it("measures the week's change without the money added, and shows the week's news", async () => {
    const DAN = "00000000-0000-4000-8000-00000000000d";
    await createUser(client, DAN, "dan@example.com");
    await close(s4, "2026-12-15", "15");
    const repo = portfolioRepository(db, DAN);
    const a = await repo.createAccount({ name: "Dan", broker: "CommSec", baseCurrency: "AUD" });
    const buy = (tradeDate: string, quantity: string, amount: string): NewTransaction => ({ accountId: a.id, type: "buy", tradeDate, currency: "AUD", fees: "0", securityId: s4, quantity, price: "12", amount });
    await repo.addTransaction(buy("2026-07-01", "100", "1000"));
    await repo.addTransaction(buy("2026-12-10", "10", "120"));
    const data = await loadDashboard(db, DAN, AS_OF);
    // 9 Dec: 100 x 12 = 1,200. 16 Dec: 110 x 15 = 1,650. 120 was added, so the change is 330 (27.5%).
    expect(data.totals[0]!.week).toMatchObject({ from: "2026-12-09", currency: "AUD" });
    expect([data.totals[0]!.week!.change.toString(), data.totals[0]!.week!.fraction!.toString()]).toEqual(["330", "0.275"]);
    expect(data.changes.map((c) => [c.ticker, c.held, c.move?.toString(), c.news])).toEqual([["DS4", true, "0.25", null]]); // 12 to 15
  });

  it("shows nothing for a user with no accounts or watchlists", async () => {
    const OTHER = "00000000-0000-4000-8000-00000000000c";
    await createUser(client, OTHER, "carol@example.com");
    const data = await loadDashboard(db, OTHER, AS_OF);
    expect(data.snapshot.accounts).toEqual([]);
    expect(data.totals).toEqual([]);
    expect(data.attention).toEqual([]);
    expect(data.changes).toEqual([]);
  });
});
