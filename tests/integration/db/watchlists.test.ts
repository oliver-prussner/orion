import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { pricesRepository } from "@/core/db/repositories/prices";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { sydneyDate, trackedSecurities, WatchlistNotFoundError, watchlistsRepository } from "@/core/db/repositories/watchlists";
import { watchlistRows } from "@/modules/watchlists/services/watchlist-items";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up securities and prices only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let wla: string;
let wlb: string;
let wlc: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney')`);
  const secs = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select id, t, n, 'stock', 'AUD' from exchanges, (values ('WLA', 'Alpha Mining'), ('WLB', 'Beta 100% Holdings'), ('WLC', 'Gamma Alpha')) v(t, n)
     where code = 'TST' returning id`,
  );
  [wla, wlb, wlc] = secs.rows.map((r) => r.id) as [string, string, string];
});

async function addPrice(securityId: string, date: string, close: string, provider = "test", retrievedAt = "2026-12-01T00:00:00Z") {
  await client.query(
    `insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) values ($1, $2, $3, 'AUD', $4, 'personal', $5)`,
    [securityId, date, close, provider, retrievedAt],
  );
}

describe("watchlists repository", () => {
  it("creates, renames and lists watchlists with item counts, auditing each change", async () => {
    const repo = watchlistsRepository(db, ALICE);
    const list = await repo.createWatchlist({ name: "Gold miners" });
    await repo.createWatchlist({ name: "Banks", description: "Big four" });
    await repo.addItem({ watchlistId: list.id, securityId: wla, note: "Cheap on reserves" });

    const renamed = await repo.updateWatchlist(list.id, { name: "Gold producers", description: "ASX gold" });
    expect(renamed).toMatchObject({ name: "Gold producers", description: "ASX gold" });

    const lists = await repo.listWatchlists();
    expect(lists.map((l) => [l.name, l.itemCount])).toEqual([
      ["Banks", 0],
      ["Gold producers", 1],
    ]);

    const audit = await client.query<{ entity_type: string; action: string }>(
      `select entity_type, action from audit_log where user_id = $1 and entity_type like 'watchlist%' order by occurred_at, id`,
      [ALICE],
    );
    expect(audit.rows.map((r) => `${r.entity_type}:${r.action}`).sort()).toEqual(
      ["watchlist_items:create", "watchlists:create", "watchlists:create", "watchlists:update"].sort(),
    );
  });

  it("refuses duplicate names, blank names and the same security twice on one list", async () => {
    const repo = watchlistsRepository(db, ALICE);
    const list = await repo.createWatchlist({ name: "Dupes" });
    await expect(repo.createWatchlist({ name: "Dupes" })).rejects.toThrow();
    await expect(repo.createWatchlist({ name: "   " })).rejects.toThrow();
    await repo.addItem({ watchlistId: list.id, securityId: wlb });
    await expect(repo.addItem({ watchlistId: list.id, securityId: wlb })).rejects.toThrow();
    await expect(repo.addItem({ watchlistId: list.id, securityId: wlc, note: "x".repeat(501) })).rejects.toThrow();
  });

  it("updates notes, removes items and deletes a list with its items", async () => {
    const repo = watchlistsRepository(db, ALICE);
    const list = await repo.createWatchlist({ name: "Short-lived" });
    const a = await repo.addItem({ watchlistId: list.id, securityId: wla });
    const b = await repo.addItem({ watchlistId: list.id, securityId: wlb });

    expect(await repo.updateItem(a.id, { note: "Watch the June quarter", entryPrice: "1.20", priceCurrency: "AUD" })).toMatchObject({ note: "Watch the June quarter", entryPrice: "1.20" });
    expect(await repo.updateItem(a.id, { targetPrice: "2" })).toMatchObject({ note: "Watch the June quarter", entryPrice: "1.20", targetPrice: "2" });
    await expect(repo.updateItem(a.id, { entryPrice: "-1" })).rejects.toThrow();
    await expect(repo.addItem({ watchlistId: list.id, securityId: wlc, entryPrice: "1" })).rejects.toThrow();
    expect(await repo.removeItem(a.id)).toBe(true);
    expect(await repo.removeItem(a.id)).toBe(false);
    expect((await repo.listItems(list.id)).map((v) => v.item.id)).toEqual([b.id]);

    expect(await repo.deleteWatchlist(list.id)).toBe(true);
    expect(await repo.getWatchlist(list.id)).toBeNull();
    const left = await client.query(`select 1 from watchlist_items where watchlist_id = $1`, [list.id]);
    expect(left.rows).toHaveLength(0);
    const audit = await client.query<{ entity_id: string; action: string }>(
      `select entity_id, action from audit_log where entity_type = 'watchlist_items' and action = 'delete' and entity_id = $1`,
      [b.id],
    );
    expect(audit.rows).toHaveLength(1);
  });

  it("shows the latest stored close and the close on the day an item was added, or null while prices are pending", async () => {
    const repo = watchlistsRepository(db, ALICE);
    const list = await repo.createWatchlist({ name: "Priced" });
    await repo.addItem({ watchlistId: list.id, securityId: wla, addedOn: "2026-11-02", entryPrice: "1.20", priceCurrency: "AUD" });
    const today = await repo.addItem({ watchlistId: list.id, securityId: wlc });
    expect(today.addedOn).toBe(sydneyDate(new Date()));

    await addPrice(wla, "2026-10-30", "1.00");
    await addPrice(wla, "2026-11-02", "1.10");
    await addPrice(wla, "2026-11-03", "1.20");
    await addPrice(wla, "2026-12-15", "1.50", "first", "2026-12-15T10:00:00Z");
    await addPrice(wla, "2026-12-15", "1.55", "second", "2026-12-16T10:00:00Z");

    const rows = await watchlistRows({ watchlists: repo, prices: pricesRepository(db) }, list.id);
    expect(rows.map((r) => r.ticker)).toEqual(["WLA", "WLC"]);
    expect(rows[0]).toMatchObject({ exchangeCode: "TST", addedOn: "2026-11-02", lastClose: { date: "2026-12-15", close: "1.55", currency: "AUD" } });
    expect(rows[0]!.sinceAdded).toMatchObject({ fromDate: "2026-11-02" });
    expect(rows[0]!.sinceAdded!.fraction.times(100).toFixed(2)).toBe("40.91");
    expect(rows[0]!.vsEntry!.times(100).toFixed(2)).toBe("29.17");
    expect(rows[1]).toMatchObject({ lastClose: null, sinceAdded: null });
  });

  it("uses the Sydney calendar date for when an item was added", () => {
    expect(sydneyDate(new Date("2026-11-02T14:30:00Z"))).toBe("2026-11-03");
    expect(sydneyDate(new Date("2026-06-30T13:59:00Z"))).toBe("2026-06-30");
  });

  it("never reads or changes another user's watchlists", async () => {
    const alice = watchlistsRepository(db, ALICE);
    const bob = watchlistsRepository(db, BOB);
    const list = await alice.createWatchlist({ name: "Private" });
    const item = await alice.addItem({ watchlistId: list.id, securityId: wla });

    expect(await bob.listWatchlists()).toEqual([]);
    expect(await bob.getWatchlist(list.id)).toBeNull();
    expect(await bob.listItems(list.id)).toEqual([]);
    expect(await bob.updateWatchlist(list.id, { name: "Mine now" })).toBeNull();
    expect(await bob.updateItem(item.id, { note: "x" })).toBeNull();
    expect(await bob.removeItem(item.id)).toBe(false);
    expect(await bob.deleteWatchlist(list.id)).toBe(false);
    await expect(bob.addItem({ watchlistId: list.id, securityId: wlb })).rejects.toThrow(WatchlistNotFoundError);
    expect(await alice.listItems(list.id)).toHaveLength(1);

    // The database refuses an item whose list belongs to someone else, even from server code.
    await expect(
      client.query(`insert into watchlist_items (user_id, watchlist_id, security_id) values ($1, $2, $3)`, [BOB, list.id, wlb]),
    ).rejects.toThrow(/does not belong/);

    // Row-level security: a signed-in user sees only their own rows.
    const seen = await asUser(client, BOB, (tx) => tx.query(`select id from watchlists union all select id from watchlist_items`));
    expect(seen.rows).toEqual([]);
  });
});

describe("security search", () => {
  it("matches ticker prefixes and names, exact tickers first, treating % and _ literally", async () => {
    const repo = securityMasterRepository(db);
    expect((await repo.search("wl")).map((s) => s.ticker)).toEqual(["WLA", "WLB", "WLC"]);
    expect((await repo.search("alpha")).map((s) => s.ticker)).toEqual(["WLA", "WLC"]);
    expect((await repo.search("WLC"))[0]).toMatchObject({ ticker: "WLC", exchangeCode: "TST" });
    expect((await repo.search("100%")).map((s) => s.ticker)).toEqual(["WLB"]);
    expect(await repo.search("_")).toEqual([]);
    expect(await repo.search("  ")).toEqual([]);
  });
});

describe("trackedSecurities", () => {
  it("lists every active security held, taken over into or watched, once each", async () => {
    const { client: c, db: fresh } = await createTestDatabase();
    await createUser(c, ALICE, "alice@example.com");
    await createUser(c, BOB, "bob@example.com");
    await c.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney')`);
    const secs = await c.query<{ id: string; ticker: string }>(
      `insert into securities (exchange_id, ticker, name, type, currency, isin)
       select id, t, t, 'stock', 'AUD', i from exchanges, (values ('HLD', 'AU000000HLD1'), ('NEW', null), ('WCH', null), ('OLD', null), ('NONE', null)) v(t, i)
       where code = 'TST' returning id, ticker`,
    );
    const id = Object.fromEntries(secs.rows.map((r) => [r.ticker, r.id])) as Record<string, string>;
    const account = await portfolioRepository(fresh, ALICE).createAccount({ name: "T", baseCurrency: "AUD" });
    const alice = portfolioRepository(fresh, ALICE);
    await alice.addTransaction({ accountId: account.id, type: "buy", tradeDate: "2026-01-02", securityId: id.HLD!, quantity: "10", price: "1", amount: "10", currency: "AUD" });
    await alice.addTransaction({ accountId: account.id, type: "takeover", tradeDate: "2026-02-02", securityId: id.HLD!, relatedSecurityId: id.NEW!, quantity: "1", relatedQuantity: "1", currency: "AUD" });
    await alice.addTransaction({ accountId: account.id, type: "buy", tradeDate: "2026-01-02", securityId: id.OLD!, quantity: "1", price: "1", amount: "1", currency: "AUD" });
    const bob = watchlistsRepository(fresh, BOB);
    const list = await bob.createWatchlist({ name: "B" });
    await bob.addItem({ watchlistId: list.id, securityId: id.WCH! });
    await bob.addItem({ watchlistId: list.id, securityId: id.HLD! });
    await c.query(`update securities set status = 'delisted', delisted_on = '2026-03-01' where ticker = 'OLD'`);

    expect(await trackedSecurities(fresh)).toEqual([
      { securityId: id.HLD, exchange: "TST", ticker: "HLD", isin: "AU000000HLD1" },
      { securityId: id.NEW, exchange: "TST", ticker: "NEW", isin: null },
      { securityId: id.WCH, exchange: "TST", ticker: "WCH", isin: null },
    ]);
  });
});
