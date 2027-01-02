import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MARKET_FUNDS } from "@/core/portfolio";
import { createDb, type Db } from "@/core/db/client";
import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { coverageRepository } from "@/core/db/repositories/coverage";
import { dataQualityRepository } from "@/core/db/repositories/data-quality";
import { dataStatusRepository } from "@/core/db/repositories/data-status";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { jobsRepository } from "@/core/db/repositories/jobs";
import { pricesRepository } from "@/core/db/repositories/prices";
import { proofGateRepository } from "@/core/db/repositories/proof-gate";
import { researchRepository } from "@/core/db/repositories/research";
import { sectorFillTargets } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import type { PlainDate } from "@/core/finance";
import { loadJobHealth } from "@/core/jobs/health-load";

// Made-up data only. Every repository method here runs raw SQL, where the
// driver (not Drizzle's column mapping) handles parameters and results.
const serverUrl = process.env.DRIVER_DATABASE_URL;
const USER = "00000000-0000-4000-8000-0000000000d1";
const stub = readFileSync(fileURLToPath(new URL("../integration/db/supabase-stub.sql", import.meta.url)), "utf8");
const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

describe.skipIf(!serverUrl)("repositories through postgres.js on a real Postgres", () => {
  const name = `orion_driver_${process.pid}_${Date.now()}`;
  let admin: postgres.Sql;
  let url: string;
  let db: Db;
  let securityId: string;

  beforeAll(async () => {
    admin = postgres(serverUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`create database ${name}`);
    const u = new URL(serverUrl!);
    u.pathname = `/${name}`;
    url = u.toString();
    const setup = postgres(url, { max: 1, onnotice: () => {} });
    // Roles belong to the whole server: create them only where they are missing.
    const [roles] = await setup<{ n: number }[]>`select count(*)::int as n from pg_roles where rolname in ('anon', 'authenticated', 'service_role')`;
    await setup.unsafe(roles?.n === 3 ? stub.replace(/^CREATE ROLE .*$/gm, "") : stub);
    await migrate(drizzle(setup), { migrationsFolder });
    await setup.unsafe(`insert into auth.users (id, email) values ('${USER}', 'driver@example.com')`);
    await setup.unsafe(`insert into public.users (id, email) values ('${USER}', 'driver@example.com')`);
    const [s] = await setup<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, 'ZZD', 'Example Driver Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    securityId = s!.id;
    await setup`
      insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) values
        (${securityId}, '2026-12-17', '1.10', 'AUD', 'eodhd', 'personal', '2026-12-17T22:00:00Z'),
        (${securityId}, '2026-12-18', '1.20', 'AUD', 'eodhd', 'personal', '2026-12-18T22:00:00Z')`;
    await setup.end();
    db = createDb(url);
  });

  afterAll(async () => {
    await (db as unknown as { $client: postgres.Sql } | undefined)?.$client?.end();
    if (admin) {
      await admin.unsafe(`drop database if exists ${name} with (force)`);
      await admin.end();
    }
  });

  it("sends a Date in raw SQL and reads timestamps back", async () => {
    const result = await db.execute(sql`select ${new Date("2026-12-19T23:51:08.863Z")}::timestamptz as at`);
    expect(String((result as unknown as { at: unknown }[])[0]!.at)).toContain("2026-12-19");
  });

  it("queues, claims, retries and finishes a job (the cron route's path)", async () => {
    const jobs = jobsRepository(db);
    const { job } = await jobs.enqueue({ type: "driver-test", idempotencyKey: "driver-test:1", payload: { day: "2026-12-20" } });
    const claimed = await jobs.claimNext("driver", new Date(), 15 * 60_000);
    expect(claimed?.id).toBe(job.id);
    expect(claimed?.lockedAt).toBeInstanceOf(Date);
    const run = await jobs.startRun(job.id, 1, "driver", new Date());
    await jobs.finishRun(run.id, "retrying", new Date(), "first try failed");
    await jobs.markForRetry(job.id, "first try failed", new Date(Date.now() - 1000));
    expect((await jobs.claimNext("driver", new Date(), 15 * 60_000))?.id).toBe(job.id);
    await jobs.markSucceeded(job.id, { ok: true }, new Date());
    expect(await jobs.claimNext("driver", new Date(), 15 * 60_000)).toBeNull();
  });

  it("reads job history and health", async () => {
    const status = dataStatusRepository(db);
    const runs = await status.systemJobRuns(new Date(Date.now() - 24 * 3_600_000));
    expect(runs.find((r) => r.type === "driver-test")?.createdAt).toBeInstanceOf(Date);
    const outcome = (await status.systemJobOutcomes()).find((o) => o.type === "driver-test");
    expect(outcome?.lastSuccessAt).toBeInstanceOf(Date);
    const health = await loadJobHealth(db, [{ type: "driver-test", timeZone: "Australia/Sydney" }]);
    expect(health.jobs.find((j) => j.type === "driver-test")?.state).toBe("ok");
  });

  it("reads stored prices", async () => {
    const prices = pricesRepository(db);
    const latest = await prices.latestCloses([securityId], "2026-12-19" as PlainDate);
    expect(latest.get(securityId)).toMatchObject({ date: "2026-12-18" });
    const between = await prices.closesBetween([securityId], "2026-12-18" as PlainDate, "2026-12-19" as PlainDate);
    expect(between.map((c) => c.date)).toEqual(["2026-12-17", "2026-12-18"]);
    expect(await prices.syncTargets("eodhd")).toEqual([]);
    expect(await prices.syncTargets("eodhd", MARKET_FUNDS)).toEqual([]);
  });

  it("runs the other raw-SQL reads without driver errors", async () => {
    await expect(corporateActionsRepository(db).syncTargets("eodhd")).resolves.toEqual([]);
    await expect(financialStatementsRepository(db).syncTargets("sec-edgar", ["NYSE", "NASDAQ"], { rawRequestKeyPrefix: "submissions:" })).resolves.toEqual([]);
    await expect(sectorFillTargets(db, "sec-edgar", ["NYSE"])).resolves.toEqual([]);
    await expect(dataQualityRepository(db).securitiesWithData()).resolves.toEqual([securityId]);
    await expect(securityMasterRepository(db).currentListing(securityId)).resolves.toBe(securityId);
    await expect(coverageRepository(db, USER).all()).resolves.toBeInstanceOf(Map);
    await expect(researchRepository(db, USER).agedClaims("2026-01-01")).resolves.toEqual([]);
    const counts = await proofGateRepository(db, USER).counts({ start: "2026-12-01", end: "2026-12-31" });
    expect(counts.tradeDecisions).toBe(0);
  });
});
