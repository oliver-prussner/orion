import { describe, expect, it } from "vitest";
import { dataStatusRepository } from "@/core/db/repositories/data-status";
import { createTestDatabase, createUser } from "./test-database";

// Made-up rates, prices and jobs only.
describe("data status repository", () => {
  it("summarises reference stores per provider and the latest system job of each type", async () => {
    const { client, db } = await createTestDatabase();
    const repo = dataStatusRepository(db);
    expect(await repo.fxRates()).toEqual([]);
    expect(await repo.latestSystemJobs()).toEqual([]);

    await client.query(`insert into fx_rates_daily (base, quote, date, rate, provider, licence, retrieved_at) values
      ('AUD', 'USD', '2026-12-14', '0.65', 'rba', 'personal', '2026-12-14T22:00:00Z'),
      ('AUD', 'USD', '2026-12-15', '0.66', 'rba', 'personal', '2026-12-15T22:00:00Z'),
      ('AUD', 'EUR', '2026-12-15', '0.60', 'rba', 'personal', '2026-12-15T22:00:00Z')`);
    await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney')`);
    await client.query(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'AAA', 'A', 'stock', 'AUD' from exchanges where code = 'TST'`);
    await client.query(`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at)
      select id, '2026-12-12', '1.00', 'AUD', 'test', 'personal', '2026-12-13T00:00:00Z' from securities`);
    await client.query(`insert into provider_responses (provider, request_key, request, content_type, body, body_sha256, licence, retrieved_at)
      values ('rba', 'k1', 'r', 'text/csv', 'b', repeat('a', 64), 'personal', '2026-12-15T22:00:00Z'),
             ('rba', 'k2', 'r', 'text/csv', 'b', repeat('b', 64), 'personal', '2026-12-14T22:00:00Z')`);

    await createUser(client, "00000000-0000-4000-8000-00000000000a", "alice@example.com");
    await client.query(`insert into jobs (type, status, created_at) values
      ('sync-fx', 'failed', '2026-12-14T22:00:00Z'), ('sync-fx', 'succeeded', '2026-12-15T22:00:00Z'), ('other', 'queued', '2026-12-15T22:00:00Z')`);
    await client.query(`insert into jobs (type, status, user_id) values ('user-job', 'queued', '00000000-0000-4000-8000-00000000000a')`);

    expect(await repo.fxRates()).toEqual([
      { provider: "rba", rows: 3, series: 2, latestDate: "2026-12-15", lastRetrievedAt: new Date("2026-12-15T22:00:00Z") },
    ]);
    expect(await repo.prices()).toEqual([
      { provider: "test", rows: 1, series: 1, latestDate: "2026-12-12", lastRetrievedAt: new Date("2026-12-13T00:00:00Z") },
    ]);
    expect(await repo.rawResponses()).toEqual([{ provider: "rba", responses: 2, lastRetrievedAt: new Date("2026-12-15T22:00:00Z") }]);
    const jobs = await repo.latestSystemJobs();
    expect(jobs.map((j) => [j.type, j.status])).toEqual([
      ["other", "queued"],
      ["sync-fx", "succeeded"],
    ]);
  });

  it("lists recent system job runs and each type's last success and failure", async () => {
    const { client, db } = await createTestDatabase();
    const repo = dataStatusRepository(db);
    expect(await repo.systemJobOutcomes()).toEqual([]);
    await createUser(client, "00000000-0000-4000-8000-00000000000a", "alice@example.com");
    await client.query(`insert into jobs (type, status, attempts, last_error, created_at, finished_at) values
      ('sync-fx', 'succeeded', 1, null, '2026-12-01T22:00:00Z', '2026-12-01T22:01:00Z'),
      ('sync-fx', 'failed', 3, 'RBA said no', '2026-12-14T22:00:00Z', '2026-12-14T22:30:00Z'),
      ('sync-fx', 'failed', 3, 'RBA said no', '2026-12-15T22:00:00Z', '2026-12-15T22:30:00Z'),
      ('sync-prices', 'queued', 0, null, '2026-12-15T22:00:00Z', null)`);
    await client.query(`insert into jobs (type, status, user_id, finished_at) values ('sync-fx', 'succeeded', '00000000-0000-4000-8000-00000000000a', '2026-12-16T00:00:00Z')`);

    const runs = await repo.systemJobRuns(new Date("2026-12-10T00:00:00Z"));
    // Newest first; the user's own job and the run before the window are left out.
    expect(runs.map((r) => r.createdAt.toISOString())).toEqual(["2026-12-15T22:00:00.000Z", "2026-12-15T22:00:00.000Z", "2026-12-14T22:00:00.000Z"]);
    expect(runs.map((r) => `${r.type}:${r.status}`).sort()).toEqual(["sync-fx:failed", "sync-fx:failed", "sync-prices:queued"]);
    expect(await repo.systemJobOutcomes()).toEqual([
      { type: "sync-fx", lastSuccessAt: new Date("2026-12-01T22:01:00Z"), lastFailureAt: new Date("2026-12-15T22:30:00Z") },
      { type: "sync-prices", lastSuccessAt: null, lastFailureAt: null },
    ]);
  });

  it("finds the sources that have failed every time since they last worked, though their job finished (D-123)", async () => {
    const { client, db } = await createTestDatabase();
    const company = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
    const job = async (type: string, day: string, steps: Record<string, unknown>, result: unknown = null) => {
      const r = await client.query<{ id: string }>("insert into jobs (type, status, result, created_at) values ($1, 'succeeded', $2, $3) returning id", [type, JSON.stringify(result), `${day}T22:00:00Z`]);
      for (const [key, value] of Object.entries(steps)) await client.query("insert into job_steps (job_id, step_key, result) values ($1, $2, $3)", [r.rows[0]!.id, key, JSON.stringify(value)]);
    };
    const failed = { status: "failed", reason: "unavailable" };
    const stored = { status: "stored" };
    await job("macro", "2026-12-10", { "abs:cpi": failed, "cash-rate": failed });
    await job("macro", "2026-12-11", { "abs:cpi": stored, "cash-rate": stored });
    await job("macro", "2026-12-12", { "abs:cpi": failed, "cash-rate": stored });
    await job("macro", "2026-12-13", { "abs:cpi": failed, "cash-rate": stored });
    // One company answering is enough; a skipped run and results without a status say nothing.
    await job("prices", "2026-12-13", { [company(1)]: failed, [company(2)]: stored });
    await job("filings", "2026-12-13", { [company(1)]: failed, [company(2)]: failed });
    await job("shorts", "2026-12-12", {}, failed);
    await job("shorts", "2026-12-13", {}, { status: "skipped" });
    await job("fx", "2026-12-13", { "AUD/USD": 3 }, { written: 3 });

    const parts = await dataStatusRepository(db).failingParts(new Date("2026-12-01T00:00:00Z"));
    expect(parts.map((p) => [p.type, p.part, p.failures, p.firstFailureAt.toISOString().slice(0, 10), p.lastOkAt?.toISOString().slice(0, 10) ?? null, p.reason])).toEqual([
      ["filings", "every-company", 2, "2026-12-13", null, "unavailable"],
      ["macro", "abs:cpi", 2, "2026-12-12", "2026-12-11", "unavailable"],
      ["shorts", "whole-job", 1, "2026-12-12", null, "unavailable"],
    ]);
  });
});
