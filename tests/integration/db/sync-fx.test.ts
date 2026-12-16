import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import { fxRatesRepository } from "@/core/db/repositories/fx-rates";
import { jobsRepository } from "@/core/db/repositories/jobs";
import { providerResponsesRepository } from "@/core/db/repositories/provider-responses";
import { SYNC_FX_JOB, createJobRunner, syncFxHandler } from "@/core/jobs";
import { RbaFxProvider } from "@/core/marketdata";
import { createTestDatabase } from "./test-database";

// Same recording as the RBA adapter tests (live F11.1 file, 2026-12-16).
const recorded = readFileSync(new URL("../../../src/core/marketdata/adapters/fixtures/rba-f11.1-excerpt.csv", import.meta.url), "utf8");

async function setup(body = recorded) {
  const { client, db } = await createTestDatabase();
  let downloads = 0;
  const provider = new RbaFxProvider({
    store: providerResponsesRepository(db),
    fetchImpl: async () => {
      downloads += 1;
      return new Response(body, { status: 200, headers: { "content-type": "text/csv" } });
    },
  });
  const jobs = jobsRepository(db);
  const fxRates = fxRatesRepository(db);
  const handler = syncFxHandler({ provider, fxRates, quotes: ["USD", "JPY"] });
  const runner = createJobRunner({ repo: jobs, handlers: { [SYNC_FX_JOB]: handler }, worker: "test", now: () => new Date(Date.now() + 1000) });
  return { client, jobs, fxRates, runner, downloads: () => downloads };
}

describe("sync-fx job", () => {
  it("stores the last ten days of AUD rates from one download", async () => {
    const t = await setup();
    const { job } = await t.jobs.enqueue({ type: SYNC_FX_JOB, payload: { day: "2026-12-17" } });
    expect(await t.runner.runOnce()).toMatchObject({ status: "succeeded" });

    expect((await t.jobs.get(job.id))?.result).toEqual({ from: "2026-12-07", to: "2026-12-17", written: { USD: 3, JPY: 3 } });
    expect(t.downloads()).toBe(1);
    const rows = await t.client.query<{ quote: string; date: string; rate: string; provider: string }>(
      "select quote, date::text, rate::text, provider from fx_rates_daily order by quote, date",
    );
    expect(rows.rows.filter((r) => r.quote === "USD")).toEqual([
      { quote: "USD", date: "2026-12-14", rate: "0.6515", provider: "rba" },
      { quote: "USD", date: "2026-12-15", rate: "0.6445", provider: "rba" },
      { quote: "USD", date: "2026-12-16", rate: "0.6425", provider: "rba" },
    ]);
    expect(await t.fxRates.latestDate("AUD", "JPY", "rba")).toBe("2026-12-16");
  });

  it("writes nothing on a repeat run with unchanged rates, and corrects changed ones", async () => {
    const t = await setup();
    await t.jobs.enqueue({ type: SYNC_FX_JOB, payload: { day: "2026-12-17" } });
    await t.runner.runOnce();
    await t.jobs.enqueue({ type: SYNC_FX_JOB, payload: { day: "2026-12-18" } });
    await t.runner.runOnce();
    // Second run served from the stored file, and no rate changed.
    expect(t.downloads()).toBe(1);
    const second = await t.client.query<{ result: unknown }>("select result from jobs order by created_at desc limit 1");
    expect(second.rows[0]?.result).toMatchObject({ written: { USD: 0, JPY: 0 } });

    const corrected = await t.fxRates.upsert(
      [{ base: "AUD", quote: "USD", date: plainDate("2026-12-16"), rate: toDecimal("0.6426") }],
      { provider: "rba", licence: "personal", retrievedAt: new Date() },
    );
    expect(corrected).toBe(1);
  });

  it("fails permanently without a day in the payload", async () => {
    const t = await setup();
    await t.jobs.enqueue({ type: SYNC_FX_JOB, payload: {} });
    expect(await t.runner.runOnce()).toMatchObject({ status: "failed" });
  });
});
