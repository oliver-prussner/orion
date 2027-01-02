import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { MARKET_FUNDS } from "@/core/portfolio";
import { jobsRepository } from "@/core/db/repositories/jobs";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { pricesRepository } from "@/core/db/repositories/prices";
import { providerResponsesRepository } from "@/core/db/repositories/provider-responses";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { CORPORATE_ACTION_CALLS_PER_RUN } from "@/core/jobs/handlers/sync-corporate-actions";
import { PRICE_CALLS_ON_SUNDAY } from "@/core/jobs/handlers/sync-prices";
import { SYNC_PRICES_JOB, createJobRunner, eodhdSymbol, syncPricesHandler } from "@/core/jobs";
import { plainDate } from "@/core/finance";
import { EodhdProvider, TiingoProvider } from "@/core/marketdata";
import { firstLooksRepository } from "@/core/db/repositories/first-looks";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import { cameDown, listingKey } from "@/core/research/first-looks";
import { addUsLooks, laterCloses } from "@/core/research/first-looks-load";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { createTestDatabase, createUser } from "./test-database";

// Recorded EODHD response (BHP.AU, 1-12 Dec 2026, public market data); every
// security in this test is served the same bars. Made-up holdings only.
const eod = readFileSync(new URL("../../../src/core/marketdata/adapters/fixtures/eodhd-eod-bhp.json", import.meta.url), "utf8");
const ALICE = "00000000-0000-4000-8000-00000000000a";

let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let calls: string[];
let status: number;
const ids = new Map<string, string>();

beforeEach(async () => {
  ({ client, db } = await createTestDatabase());
  calls = [];
  status = 200;
  await createUser(client, ALICE, "alice@example.com");
  const secs = await client.query<{ id: string; ticker: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select e.id, v.t, 'Test ' || v.t, 'stock', e.currency from exchanges e
     join (values ('ASX', 'HLD'), ('ASX', 'WAT'), ('NYSE', 'BRK.B'), ('ASX', 'OLD')) v(x, t) on e.code = v.x
     returning id, ticker`,
  );
  for (const r of secs.rows) ids.set(r.ticker, r.id);
  await client.query(`update securities set status = 'delisted', delisted_on = '2026-01-01' where ticker = 'OLD'`);

  const repo = portfolioRepository(db, ALICE);
  const account = await repo.createAccount({ name: "Test", broker: "CommSec", baseCurrency: "AUD" });
  await repo.addTransaction({ accountId: account.id, type: "buy", tradeDate: "2026-07-01", currency: "AUD", fees: "0", securityId: ids.get("HLD")!, quantity: "1", price: "1", amount: "1" });
  const lists = watchlistsRepository(db, ALICE);
  const list = await lists.createWatchlist({ name: "Ideas" });
  for (const t of ["WAT", "BRK.B", "HLD", "OLD"]) await lists.addItem({ watchlistId: list.id, securityId: ids.get(t)! });
});

function runner(callsPerRun?: number, tiingo?: { status: number }, listUsLooks = () => addUsLooks(db, [ALICE])) {
  const store = providerResponsesRepository(db);
  const handler = syncPricesHandler({
    provider: () =>
      new EodhdProvider({
        apiKey: "test-key",
        store,
        fetchImpl: async (url) => {
          calls.push(new URL(url).pathname);
          return new Response(status === 200 ? eod : "limit", { status });
        },
      }),
    prices: pricesRepository(db),
    providerId: "eodhd",
    callsPerRun,
    usProvider: () =>
      tiingo
        ? new TiingoProvider({
            apiKey: "test-key",
            store,
            fetchImpl: async (url) => {
              calls.push(new URL(url).pathname);
              const rows = [{ date: "2026-12-11T00:00:00.000Z", open: 10, high: 12, low: 9, close: 11.25, adjClose: 11.25, volume: 500, divCash: 0, splitFactor: 1 }];
              return new Response(tiingo.status === 200 ? JSON.stringify(rows) : "no", { status: tiingo.status });
            },
          })
        : null,
    addUsLooks: listUsLooks,
  });
  const jobs = jobsRepository(db);
  return { jobs, run: createJobRunner({ repo: jobs, handlers: { [SYNC_PRICES_JOB]: handler }, worker: "test", now: () => new Date(Date.now() + 1000) }) };
}

describe("sync-prices job", () => {
  it("also prices a researched company nobody holds or watches", async () => {
    const added = await client.query<{ id: string }>(
      `insert into securities (exchange_id, ticker, name, type, currency) select id, 'RES', 'Test RES', 'stock', currency from exchanges where code = 'ASX' returning id`,
    );
    await client.query("insert into research_reports (user_id, security_id) values ($1, $2)", [ALICE, added.rows[0]!.id]);
    const t = runner();
    await t.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-11" } });
    expect(await t.run.runOnce()).toMatchObject({ status: "succeeded" });
    expect(calls).toContain("/api/eod/RES.AU");
    expect(calls[0]).toBe("/api/eod/HLD.AU");
  });

  it("makes only a few calls on a Sunday, when dividends and splits are read", () => {
    expect(PRICE_CALLS_ON_SUNDAY + CORPORATE_ACTION_CALLS_PER_RUN).toBeLessThanOrEqual(20);
  });

  it("prices held securities first, then watchlist ones, skipping delisted ones", async () => {
    const t = runner();
    const { job } = await t.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-13" } });
    expect(await t.run.runOnce()).toMatchObject({ status: "succeeded" });
    expect(calls).toEqual(["/api/eod/HLD.AU", "/api/eod/BRK-B.US", "/api/eod/WAT.AU"]);
    const result = (await t.jobs.get(job.id))?.result as { fetched: number; results: Record<string, { written: number }> };
    expect(result.fetched).toBe(3);
    expect(result.results["HLD.AU"]?.written).toBe(9);
    const latest = await pricesRepository(db).latestCloses([ids.get("HLD")!]);
    expect(latest.get(ids.get("HLD")!)?.close.toString()).toBe("56.1");
  });

  it("does not let a company the provider has no prices for take a call every morning (D-117)", async () => {
    const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const order = async () => (await pricesRepository(db).syncTargets("eodhd")).map((t) => t.ticker);
    const asked = async (ticker: string, on: string, result: object) => {
      const job = await client.query<{ id: string }>("insert into jobs (type, payload, status) values ('sync-prices', $1, 'succeeded') returning id", [{ day: on }]);
      await client.query("insert into job_steps (job_id, step_key, result) values ($1, $2, $3)", [job.rows[0]!.id, ids.get(ticker), result]);
    };
    expect(await order()).toEqual(["HLD", "BRK.B", "WAT"]);
    // Cut off by the daily limit is not an answer, so its place is kept.
    await asked("BRK.B", day(1), { status: "failed", reason: "rate_limited" });
    expect(await order()).toEqual(["HLD", "BRK.B", "WAT"]);
    await asked("BRK.B", day(1), { status: "failed", reason: "not_found" });
    expect(await order()).toEqual(["HLD", "WAT", "BRK.B"]);
    // A holding with nothing to show waits its turn too, and is first again a week later.
    await asked("HLD", day(2), { status: "stored", written: 0 });
    expect(await order()).toEqual(["WAT", "HLD", "BRK.B"]);
    await client.query("update jobs set payload = $1 where payload->>'day' = $2", [{ day: day(8) }, day(2)]);
    expect(await order()).toEqual(["HLD", "WAT", "BRK.B"]);
  });

  it("spends leftover calls on ASX companies passed over, nearest to the price worth another look first (D-161)", async () => {
    const add = async (ticker: string, below: string | null, more: { verdict?: string; on?: string } = {}) => {
      await client.query(`insert into securities (exchange_id, ticker, name, type, currency) select id, $1, 'Test ' || $1, 'stock', currency from exchanges where code = 'ASX' on conflict do nothing`, [ticker]);
      await client.query(
        `insert into first_looks (user_id, exchange_code, ticker, company_name, looked_on, currency, price, price_date, verdict, reason, look_again_below) values ($1, 'ASX', $2, 'Test', $3, 'AUD', '10', $3, $4, 'Made-up', $5)`,
        [ALICE, ticker, more.on ?? "2026-12-01", more.verdict ?? "set_aside", below],
      );
    };
    await add("FAR", "5");
    await add("NEAR", "9");
    await add("NOPR", null);
    await add("FULL", "9.5", { verdict: "full_case" });
    await add("LATER", "9.5", { on: "2026-11-01" });
    await add("LATER", null, { on: "2026-12-02" });
    await add("WAT", "9.9");

    // Three followed companies take their calls first, so four calls leave one.
    const t = runner(4);
    const first = await t.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-13" } });
    expect(await t.run.runOnce()).toMatchObject({ status: "succeeded" });
    expect(calls).toEqual(["/api/eod/HLD.AU", "/api/eod/BRK-B.US", "/api/eod/WAT.AU", "/api/eod/NEAR.AU"]);
    expect((await t.jobs.get(first.job.id))?.result).toMatchObject({ fetched: 3, waiting: 0, looksRead: 1 });

    // The one read lately goes behind the one never read.
    const order = async () => (await pricesRepository(db).lookTargets("eodhd", plainDate("2026-12-14"), 9)).map((l) => l.ticker);
    expect(await order()).toEqual(["FAR", "WAT", "NEAR"]);
    // One taken back is not watched (D-174).
    await client.query("update first_looks set withdrawn_at = now(), withdrawn_reason = 'Slip' where ticker = 'FAR'");
    expect(await order()).toEqual(["WAT", "NEAR"]);
    await client.query("update first_looks set withdrawn_at = null, withdrawn_reason = null where ticker = 'FAR'");

    // With no call to spare, none is made for them.
    calls = [];
    const tight = runner(2);
    await tight.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-15" } });
    expect(await tight.run.runOnce()).toMatchObject({ status: "succeeded" });
    expect(calls).toHaveLength(2);
    expect(calls.join()).not.toMatch(/FAR|NEAR/);

    // A company on hold has a call of its own each day, ahead of the rest, once every two weeks (D-175).
    await add("HELD", "8", { verdict: "on_hold" });
    calls = [];
    const full = runner(8);
    await full.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-16" } });
    expect(await full.run.runOnce()).toMatchObject({ status: "succeeded" });
    expect(calls[0]).toBe("/api/eod/HELD.AU");
    expect(calls.filter((c) => c.includes("HELD"))).toHaveLength(1);
    calls = [];
    const next = runner(8);
    await next.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-17" } });
    expect(await next.run.runOnce()).toMatchObject({ status: "succeeded" });
    expect(calls[0]).not.toBe("/api/eod/HELD.AU");
  });

  it("reads passed-over companies abroad in turn, and stores a price only when it agrees with the one looked up (D-167)", async () => {
    // Every company is served BHP's closes, 55.65 to 56.10, which are pence in London.
    const look = async (exchange: string, ticker: string, currency: string, price: string, below: string, verdict = "on_hold") => {
      const { rows } = await client.query<{ id: string }>(
        `insert into securities (exchange_id, ticker, name, type, currency) select id, $2, 'Test ' || $2::text, 'stock', $3 from exchanges where code = $1 returning id`,
        [exchange, ticker, currency],
      );
      ids.set(ticker, rows[0]!.id);
      await client.query(
        `insert into first_looks (user_id, exchange_code, ticker, company_name, looked_on, currency, price, price_date, verdict, reason, look_again_below)
         values ($1, $2, $3::text, 'Test ' || $3::text, '2026-12-02', $4, $5, '2026-12-02', $7, 'Made-up reason.', $6)`,
        [ALICE, exchange, ticker, currency, price, below, verdict],
      );
    };
    await look("LSE", "GOOD", "GBP", "0.58", "0.57");
    await look("TSX", "WRONG", "CAD", "4.10", "3.00");
    // Set aside, so it waits until those on hold have had their turn.
    await look("STO", "ASIDE-B", "SEK", "56.00", "50.00", "set_aside");
    await look("HKEX", "0001", "HKD", "56.00", "50.00");

    const t = runner(8);
    const { job } = await t.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-12" } });
    expect(await t.run.runOnce()).toMatchObject({ status: "succeeded" });
    expect(calls.slice(0, 2).sort()).toEqual(["/api/eod/GOOD.LSE", "/api/eod/WRONG.TO"]);
    expect(calls.join()).not.toMatch(/0001|ASIDE/);
    const results = ((await t.jobs.get(job.id))?.result as { results: Record<string, unknown> }).results;
    expect(results["WRONG.TO"]).toMatchObject({ status: "failed", reason: "price_mismatch" });
    const closes = await pricesRepository(db).latestCloses([ids.get("GOOD")!, ids.get("WRONG")!]);
    expect(closes.get(ids.get("GOOD")!)).toMatchObject({ currency: "GBP" });
    expect(closes.get(ids.get("GOOD")!)!.close.toString()).toBe("0.561");
    expect(closes.has(ids.get("WRONG")!)).toBe(false);

    // The fall to the look-again price is noticed.
    const looks = await firstLooksRepository(db, ALICE).all();
    const later = await laterCloses(db, looks);
    expect(looks.filter((l) => cameDown(l, later.get(listingKey(l)))).map((l) => l.ticker)).toEqual(["GOOD"]);

    // Neither is asked for again within two weeks, refused or not.
    const again = (day: string) => pricesRepository(db).lookTargets("eodhd", plainDate(day), 9, { exchanges: ["LSE", "TSX", "STO"], everyDays: 14 }).then((x) => x.map((l) => l.ticker));
    expect(await again("2026-12-15")).toEqual(["ASIDE-B"]);
    const dueAgain = await again("2026-12-26");
    expect(dueAgain.slice(0, 2).sort()).toEqual(["GOOD", "WRONG"]);
    expect(dueAgain[2]).toBe("ASIDE-B");
  });

  it("spends no call on a researched company abroad before someone looked up its price", async () => {
    const added = await client.query<{ id: string }>(
      `insert into securities (exchange_id, ticker, name, type, currency) select id, 'NOREF', 'Test NOREF', 'stock', currency from exchanges where code = 'LSE' returning id`,
    );
    await client.query("insert into research_reports (user_id, security_id) values ($1, $2)", [ALICE, added.rows[0]!.id]);
    const t = runner();
    const { job } = await t.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-11" } });
    await t.run.runOnce();
    expect(calls.join()).not.toContain("NOREF");
    expect((await t.jobs.get(job.id))?.result).toMatchObject({ unchecked: ["LSE:NOREF"], waiting: 0 });
    await valuationDraftsRepository(db, ALICE).create({ securityId: added.rows[0]!.id, inputs: { ...exampleValuationInputs, currency: "GBP", price: "0.60", priceDate: "2026-12-04" }, notes: null, source: "test" });
    await t.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-12" } });
    await t.run.runOnce();
    expect(calls).toContain("/api/eod/NOREF.LSE");
    expect((await pricesRepository(db).latestCloses([added.rows[0]!.id])).get(added.rows[0]!.id)!.close.toString()).toBe("0.561");
  });

  it("stops asking for a company a month after it was taken over", async () => {
    const [account] = await portfolioRepository(db, ALICE).listAccounts();
    const takeover = (tradeDate: string) =>
      portfolioRepository(db, ALICE).addTransaction({ accountId: account!.id, type: "takeover", tradeDate, currency: "AUD", fees: "0", securityId: ids.get("HLD")!, relatedSecurityId: ids.get("WAT")!, quantity: "1", relatedQuantity: "2" });
    const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const tickers = async () => (await pricesRepository(db).syncTargets("eodhd")).map((t) => t.ticker);
    await takeover(day(5));
    expect(await tickers()).toContain("HLD");
    await client.query("update transactions set trade_date = $1 where type = 'takeover'", [day(40)]);
    // The company that took it over is now held, so it is still priced, first.
    expect(await tickers()).toEqual(["WAT", "BRK.B"]);
  });

  it("prices the ASX 200 and S&P 500 funds once there is a portfolio, so performance can be compared with it", async () => {
    await client.query(`insert into securities (exchange_id, ticker, name, type, currency) select id, t, 'Test index fund', 'etf', currency from exchanges, unnest(array['IVV', 'STW']) t where code = 'ASX' on conflict do nothing`);
    const t = runner();
    await t.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-11" } });
    expect(await t.run.runOnce()).toMatchObject({ status: "succeeded" });
    expect(calls.slice(0, 3)).toEqual(["/api/eod/HLD.AU", "/api/eod/IVV.AU", "/api/eod/STW.AU"]);
    await client.query("delete from transactions");
    const tickers = (await pricesRepository(db).syncTargets("eodhd", MARKET_FUNDS)).map((x) => x.ticker);
    expect(tickers).not.toContain("IVV");
    expect(tickers).not.toContain("STW");
  });

  it("stays within the call budget and skips securities already up to date", async () => {
    const first = runner(1);
    await first.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-13" } });
    await first.run.runOnce();
    expect(calls).toEqual(["/api/eod/HLD.AU"]);
    // Next run (Monday 14 Dec): HLD has Friday 11 Dec, the newest possible close, so it is skipped.
    const second = runner(5);
    const { job } = await second.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-14" } });
    await second.run.runOnce();
    expect(calls.slice(1)).toEqual(["/api/eod/BRK-B.US", "/api/eod/WAT.AU"]);
    expect((await second.jobs.get(job.id))?.result).toMatchObject({ upToDate: 1, fetched: 2, waiting: 0 });
  });

  it("spends no call on a market that was closed, so the calls go to companies still waiting", async () => {
    // Everyone has 24 Dec's close. On 29 Dec only New York has traded since: ASX was shut from Christmas to Monday 28 Dec.
    for (const t of ["HLD", "WAT", "BRK.B"]) {
      await client.query(
        `insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at)
         select $1, '2026-12-24', '1', currency, 'eodhd', 'personal', now() from securities where id = $1`,
        [ids.get(t)!],
      );
    }
    const t = runner();
    const { job } = await t.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-29" } });
    expect(await t.run.runOnce()).toMatchObject({ status: "succeeded" });
    expect(calls).toEqual(["/api/eod/BRK-B.US"]);
    expect((await t.jobs.get(job.id))?.result).toMatchObject({ upToDate: 2, fetched: 1, newestExpected: { ASX: "2026-12-24", NYSE: "2026-12-28" } });
  });

  it("prices US shares from their own source, so they take none of the ASX calls (D-151)", async () => {
    const t = runner(2, { status: 200 });
    const { job } = await t.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-14" } });
    expect(await t.run.runOnce()).toMatchObject({ status: "succeeded" });
    expect(calls.sort()).toEqual(["/api/eod/HLD.AU", "/api/eod/WAT.AU", "/tiingo/daily/BRK-B/prices"]);
    expect((await t.jobs.get(job.id))?.result).toMatchObject({ fetched: 3, waiting: 0, usCalls: 1, usStopped: false });
    const { rows } = await client.query(`select date::text, close, currency, provider from prices_daily where security_id = $1`, [ids.get("BRK.B")!]);
    expect(rows).toEqual([{ date: "2026-12-11", close: "11.25", currency: "USD", provider: "tiingo" }]);
  });

  it("asks the first source for US shares again once the second refuses the key", async () => {
    await client.query(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'AAA', 'Test AAA', 'stock', 'USD' from exchanges where code = 'NYSE'`);
    await client.query(`insert into watchlist_items (watchlist_id, security_id, user_id) select w.id, s.id, w.user_id from watchlists w, securities s where s.ticker = 'AAA'`);
    const t = runner(5, { status: 401 });
    const { job } = await t.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-14" } });
    expect(await t.run.runOnce()).toMatchObject({ status: "succeeded" });
    expect(calls.filter((c) => c.startsWith("/tiingo"))).toHaveLength(1);
    expect(calls.filter((c) => c.endsWith(".US"))).toHaveLength(1);
    expect((await t.jobs.get(job.id))?.result).toMatchObject({ usCalls: 1, usStopped: true, rateLimited: false });
  });

  it("stops at the provider's daily limit without failing", async () => {
    status = 429;
    const t = runner();
    const { job } = await t.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-13" } });
    expect(await t.run.runOnce()).toMatchObject({ status: "succeeded" });
    expect(calls).toHaveLength(1);
    expect((await t.jobs.get(job.id))?.result).toMatchObject({ rateLimited: true, fetched: 1, waiting: 2 });
  });
});

describe("price sync helpers", () => {
  it("maps Orion exchanges to EODHD symbols", () => {
    expect(eodhdSymbol({ symbol: null, ticker: "BHP", exchangeCode: "ASX" })).toBe("BHP.AU");
    expect(eodhdSymbol({ symbol: null, ticker: "BRK.B", exchangeCode: "NYSE" })).toBe("BRK-B.US");
    expect(eodhdSymbol({ symbol: "XYZ.AU", ticker: "ABC", exchangeCode: "ASX" })).toBe("XYZ.AU");
    expect(eodhdSymbol({ symbol: null, ticker: "BP.", exchangeCode: "LSE" })).toBe("BP.LSE");
    expect(eodhdSymbol({ symbol: null, ticker: "REI.UN", exchangeCode: "TSX" })).toBe("REI-UN.TO");
    expect(eodhdSymbol({ symbol: null, ticker: "7203", exchangeCode: "TSE" })).toBeNull();
  });

  it("still reads the morning's prices when a US company on hold cannot be listed, and says so (D-170)", async () => {
    const t = runner(undefined, { status: 200 }, () => Promise.reject(new Error("made-up failure")));
    const { job } = await t.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-11" } });
    expect(await t.run.runOnce()).toMatchObject({ status: "succeeded" });
    expect(calls).toContain("/api/eod/HLD.AU");
    expect((await t.jobs.get(job.id))?.result).toMatchObject({ usLooksError: expect.stringContaining("could not be listed") });
  });

  it("reads US companies on hold with the US source's spare calls, and never with the first source's (D-170)", async () => {
    const look = (ticker: string, verdict: string) =>
      client.query(
        `insert into first_looks (user_id, exchange_code, ticker, company_name, looked_on, currency, price, price_date, verdict, reason, look_again_below)
         values ($1, 'NASDAQ', $2::text, 'Test ' || $2::text, '2026-12-02', 'USD', '15', '2026-12-02', $3, 'Made-up reason.', '12')`,
        [ALICE, ticker, verdict],
      );
    await look("HOLD", "on_hold");
    await look("ASIDE", "set_aside");
    // Without the US source nothing is listed or read.
    const without = runner();
    await without.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-11" } });
    await without.run.runOnce();
    expect((await client.query("select 1 from securities where ticker in ('HOLD', 'ASIDE')")).rows).toEqual([]);
    calls = [];
    const refused = runner(undefined, { status: 401 });
    await refused.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-12" } });
    await refused.run.runOnce();
    expect(calls.join()).not.toMatch(/HOLD|ASIDE/);
    calls = [];
    const t = runner(undefined, { status: 200 });
    const { job } = await t.jobs.enqueue({ type: SYNC_PRICES_JOB, payload: { day: "2026-12-13" } });
    await t.run.runOnce();
    expect(calls).toContain("/tiingo/daily/HOLD/prices");
    expect(calls.join()).not.toContain("ASIDE");
    expect((await t.jobs.get(job.id))?.result).toMatchObject({ looksRead: 1 });
    // The close is noticed as at or under the look-again price of 12.
    const looks = await firstLooksRepository(db, ALICE).all();
    const later = await laterCloses(db, looks);
    expect(looks.filter((l) => cameDown(l, later.get(listingKey(l)))).map((l) => l.ticker)).toEqual(["HOLD"]);
  });
});
