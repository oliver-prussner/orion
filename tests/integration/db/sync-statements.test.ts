import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { jobsRepository } from "@/core/db/repositories/jobs";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { providerResponsesRepository } from "@/core/db/repositories/provider-responses";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { SYNC_STATEMENTS_JOB, createJobRunner, syncStatementsHandler } from "@/core/jobs";
import { SecEdgarProvider } from "@/core/marketdata";
import { createTestDatabase, createUser } from "./test-database";

// Recorded SEC responses (public domain): a Coca-Cola company facts excerpt,
// served for every CIK, and an excerpt of SEC's ticker list. Made-up holdings only.
const facts = readFileSync(new URL("../../../src/core/marketdata/adapters/fixtures/sec-companyfacts-ko-excerpt.json", import.meta.url), "utf8");
const tickers = readFileSync(new URL("../../../src/core/marketdata/adapters/fixtures/sec-company-tickers-excerpt.json", import.meta.url), "utf8");
const ALICE = "00000000-0000-4000-8000-00000000000a";

let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let calls: string[];
const ids = new Map<string, string>();

beforeEach(async () => {
  ({ client, db } = await createTestDatabase());
  calls = [];
  await createUser(client, ALICE, "alice@example.com");
  const secs = await client.query<{ id: string; ticker: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select e.id, v.t, 'Test ' || v.t, 'stock', e.currency from exchanges e
     join (values ('NYSE', 'KO'), ('NYSE', 'BRK.B'), ('NASDAQ', 'NOPE'), ('ASX', 'BHP')) v(x, t) on e.code = v.x
     returning id, ticker`,
  );
  for (const r of secs.rows) ids.set(r.ticker, r.id);
  const repo = portfolioRepository(db, ALICE);
  const account = await repo.createAccount({ name: "Test", broker: "CommSec", baseCurrency: "AUD" });
  await repo.addTransaction({ accountId: account.id, type: "buy", tradeDate: "2026-07-01", currency: "USD", fees: "0", securityId: ids.get("BRK.B")!, quantity: "1", price: "1", amount: "1" });
  const lists = watchlistsRepository(db, ALICE);
  const list = await lists.createWatchlist({ name: "Ideas" });
  for (const t of ["KO", "NOPE", "BHP"]) await lists.addItem({ watchlistId: list.id, securityId: ids.get(t)! });
});

function runner(now: Date) {
  const handler = syncStatementsHandler({
    provider: () =>
      new SecEdgarProvider({
        store: providerResponsesRepository(db),
        userAgent: "Orion test",
        now: () => now,
        fetchImpl: async (url) => {
          calls.push(new URL(url).pathname);
          return new Response(url.endsWith("company_tickers.json") ? tickers : facts, { status: 200, headers: { "content-type": "application/json" } });
        },
      }),
    statements: financialStatementsRepository(db),
    now: () => now,
  });
  const jobs = jobsRepository(db);
  return { jobs, run: createJobRunner({ repo: jobs, handlers: { [SYNC_STATEMENTS_JOB]: handler }, worker: "test", now: () => new Date(Date.now() + 1000) }) };
}

describe("sync-statements job", () => {
  it("looks up CIKs once, stores US statements (held first) and leaves out ASX and unlisted codes", async () => {
    const t = runner(new Date());
    const { job } = await t.jobs.enqueue({ type: SYNC_STATEMENTS_JOB, payload: {} });
    expect(await t.run.runOnce()).toMatchObject({ status: "succeeded" });
    expect(calls).toEqual(["/files/company_tickers.json", "/api/xbrl/companyfacts/CIK0001067983.json", "/api/xbrl/companyfacts/CIK0000021344.json"]);
    const result = (await t.jobs.get(job.id))?.result as { securities: number; fetched: number; notListedBySec: string[]; results: Record<string, { status: string; statements: number }> };
    expect(result).toMatchObject({ securities: 3, fetched: 2, notListedBySec: ["NASDAQ:NOPE"] });
    expect(result.results["NYSE:KO"]?.status).toBe("stored");
    const stored = await financialStatementsRepository(db).listForSecurity(ids.get("KO")!, { provider: "sec-edgar" });
    expect(stored.length).toBe(result.results["NYSE:KO"]!.statements);
    expect(stored.length).toBeGreaterThan(0);
    const cik = await client.query<{ symbol: string }>("select symbol from security_identifiers where security_id = $1 and provider = 'sec-edgar'", [ids.get("KO")]);
    expect(cik.rows).toEqual([{ symbol: "0000021344" }]);
  });

  it("does not fetch again until a new annual report is due", async () => {
    const first = runner(new Date());
    await first.jobs.enqueue({ type: SYNC_STATEMENTS_JOB, payload: {} });
    await first.run.runOnce();
    calls = [];
    const second = runner(new Date(Date.now() + 2 * 24 * 60 * 60 * 1000));
    const { job } = await second.jobs.enqueue({ type: SYNC_STATEMENTS_JOB, payload: { day: "next" } });
    await second.run.runOnce();
    // NOPE has no CIK, so the ticker list is read again (from the raw store, no call).
    expect(calls).toEqual([]);
    expect((await second.jobs.get(job.id))?.result).toMatchObject({ securities: 3, upToDate: 2, fetched: 0 });
  });
});
