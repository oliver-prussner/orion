import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { dataQualityRepository } from "@/core/db/repositories/data-quality";
import { jobsRepository } from "@/core/db/repositories/jobs";
import { journalRepository } from "@/core/db/repositories/journal";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { predictionsRepository } from "@/core/db/repositories/predictions";
import { providerResponsesRepository } from "@/core/db/repositories/provider-responses";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { currency, plainDate, toDecimal } from "@/core/finance";
import { SYNC_CORPORATE_ACTIONS_JOB, corporateActionRange, createJobRunner, isSunday, syncCorporateActionsHandler } from "@/core/jobs";
import { EodhdProvider, TiingoProvider } from "@/core/marketdata";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { createTestDatabase, createUser } from "./test-database";

// Recorded EODHD responses (BHP.AU dividends, AAPL.US splits, public market
// data), served for every security. Made-up holdings only.
const div = readFileSync(new URL("../../../src/core/marketdata/adapters/fixtures/eodhd-div-bhp.json", import.meta.url), "utf8");
const splits = readFileSync(new URL("../../../src/core/marketdata/adapters/fixtures/eodhd-splits-aapl.json", import.meta.url), "utf8");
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
     join (values ('ASX', 'HLD'), ('ASX', 'WAT')) v(x, t) on e.code = v.x
     returning id, ticker`,
  );
  for (const r of secs.rows) ids.set(r.ticker, r.id);
  const repo = portfolioRepository(db, ALICE);
  const account = await repo.createAccount({ name: "Test", broker: "CommSec", baseCurrency: "AUD" });
  await repo.addTransaction({ accountId: account.id, type: "buy", tradeDate: "2025-01-02", currency: "AUD", fees: "0", securityId: ids.get("HLD")!, quantity: "100", price: "1", amount: "100" });
});

function runner({ us, ...options }: { anyDay?: boolean; callsPerRun?: number; us?: { status: number } } = {}) {
  const handler = syncCorporateActionsHandler({
    provider: () =>
      new EodhdProvider({
        apiKey: "test-key",
        store: providerResponsesRepository(db),
        fetchImpl: async (url) => {
          const path = new URL(url).pathname;
          calls.push(path);
          return new Response(path.includes("/div/") ? div : splits, { status: 200 });
        },
      }),
    usProvider: () =>
      us
        ? new TiingoProvider({
            apiKey: "test-key",
            store: providerResponsesRepository(db),
            fetchImpl: async (url) => {
              calls.push(new URL(url).pathname);
              const rows = [
                { date: "2026-12-08T00:00:00.000Z", close: 30, divCash: 0.2, splitFactor: 1 },
                { date: "2026-12-09T00:00:00.000Z", close: 10, divCash: 0, splitFactor: 3 },
              ];
              return new Response(us.status === 200 ? JSON.stringify(rows) : "no", { status: us.status });
            },
          })
        : null,
    actions: corporateActionsRepository(db),
    providerId: "eodhd",
    ...options,
  });
  const jobs = jobsRepository(db);
  return { jobs, run: createJobRunner({ repo: jobs, handlers: { [SYNC_CORPORATE_ACTIONS_JOB]: handler }, worker: "test", now: () => new Date(Date.now() + 1000) }) };
}

describe("sync-corporate-actions job", () => {
  it("also reads splits for an untraded company whose price jumped with nothing to explain it, after the traded ones (D-119)", async () => {
    const quality = dataQualityRepository(db);
    const jump = { securityId: ids.get("WAT")!, check: "price_jump" as const, subjectDate: plainDate("2020-08-31"), detail: "Made up" };
    await quality.reconcile(ids.get("WAT")!, [jump], new Date());
    const t = runner();
    const { job } = await t.jobs.enqueue({ type: SYNC_CORPORATE_ACTIONS_JOB, payload: { day: "2026-12-13" } });
    expect(await t.run.runOnce()).toMatchObject({ status: "succeeded" });
    expect(calls).toEqual(["/api/div/HLD.AU", "/api/splits/HLD.AU", "/api/div/WAT.AU", "/api/splits/WAT.AU"]);
    expect((await t.jobs.get(job.id))?.result).toMatchObject({ results: { "WAT.AU": { status: "stored", from: "2020-08-24" } } });
    const actions = await corporateActionsRepository(db).listForSecurities([ids.get("WAT")!]);
    expect(actions.filter((a) => a.type === "split").map((a) => a.exDate)).toEqual(["2020-08-31"]);
    // Nobody owns it, so its dividends are not said to be fully read.
    expect(await corporateActionsRepository(db).checkedAmong([ids.get("WAT")!])).toEqual(new Set());
    await quality.reconcile(ids.get("WAT")!, [], new Date());
    expect((await corporateActionsRepository(db).syncTargets("eodhd")).map((x) => x.ticker)).toEqual(["HLD"]);
  });

  it("then reads companies with a forecast to measure, taking turns (D-120)", async () => {
    const added = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'FOR', 'Test FOR', 'stock', currency from exchanges where code = 'ASX' returning id`);
    for (const securityId of [ids.get("WAT")!, added.rows[0]!.id]) {
      await valuationsRepository(db, ALICE).saveVersion({ securityId, asOf: plainDate("2026-12-16"), inputs: exampleValuationInputs, dataSnapshot: { source: "test" } });
    }
    await predictionsRepository(db, ALICE).syncFromValuations();
    const order = async () => (await corporateActionsRepository(db).syncTargets("eodhd")).map((t) => [t.ticker, t.firstTradeDate]);
    // The example valuation's price is from 2026-12-15.
    expect(await order()).toEqual([["HLD", "2025-01-02"], ["FOR", "2026-12-15"], ["WAT", "2026-12-15"]]);
    const t = runner({ callsPerRun: 4 });
    await t.jobs.enqueue({ type: SYNC_CORPORATE_ACTIONS_JOB, payload: { day: "2026-12-20" } });
    expect(await t.run.runOnce()).toMatchObject({ status: "succeeded" });
    expect(calls).toEqual(["/api/div/HLD.AU", "/api/splits/HLD.AU", "/api/div/FOR.AU", "/api/splits/FOR.AU"]);
    expect((await order()).map(([ticker]) => ticker)).toEqual(["HLD", "WAT", "FOR"]);
    // A decision not to buy is measured too, from its own day.
    await journalRepository(db, ALICE).recordDecision({ securityId: ids.get("WAT")!, action: "pass", decidedOn: "2026-12-11", reasons: "Made-up reason." });
    expect((await order())[1]).toEqual(["WAT", "2026-12-11"]);
    await dataQualityRepository(db).reconcile(added.rows[0]!.id, [{ securityId: added.rows[0]!.id, check: "price_jump", subjectDate: plainDate("2026-12-10"), detail: "Made up" }], new Date());
    expect((await order())[1]).toEqual(["FOR", "2026-12-03"]);
  });

  it("includes shares received in a takeover, from that day", async () => {
    const [account] = await portfolioRepository(db, ALICE).listAccounts();
    await portfolioRepository(db, ALICE).addTransaction({ accountId: account!.id, type: "takeover", tradeDate: "2026-06-01", currency: "AUD", fees: "0", securityId: ids.get("HLD")!, relatedSecurityId: ids.get("WAT")!, quantity: "1", relatedQuantity: "2" });
    expect((await corporateActionsRepository(db).syncTargets("eodhd")).map((t) => [t.ticker, t.firstTradeDate, t.traded])).toEqual([["HLD", "2025-01-02", true], ["WAT", "2026-06-01", true]]);
  });

  it("runs on Sundays only, for traded securities, and stores dividends within the range", async () => {
    expect(isSunday(plainDate("2026-12-13"))).toBe(true);
    const t = runner();
    const monday = await t.jobs.enqueue({ type: SYNC_CORPORATE_ACTIONS_JOB, payload: { day: "2026-12-14" } });
    await t.run.runOnce();
    expect((await t.jobs.get(monday.job.id))?.result).toMatchObject({ skipped: expect.stringContaining("Sundays") });
    expect(calls).toEqual([]);

    const { job } = await t.jobs.enqueue({ type: SYNC_CORPORATE_ACTIONS_JOB, payload: { day: "2026-12-13" } });
    expect(await t.run.runOnce()).toMatchObject({ status: "succeeded" });
    // Only HLD was traded; WAT is not checked.
    expect(calls).toEqual(["/api/div/HLD.AU", "/api/splits/HLD.AU"]);
    expect((await t.jobs.get(job.id))?.result).toMatchObject({ securities: 1, fetched: 1 });
    // Read for HLD, never for WAT: "no dividends" may only be said of HLD.
    expect(await corporateActionsRepository(db).checkedAmong([ids.get("HLD")!, ids.get("WAT")!])).toEqual(new Set([ids.get("HLD")!]));
    const stored = await corporateActionsRepository(db).listForSecurities([ids.get("HLD")!]);
    expect(stored.length).toBeGreaterThan(0);
    expect(stored.every((a) => a.type === "dividend" && a.exDate >= "2025-01-02")).toBe(true); // 2014 and 2020 splits are before the first trade
    expect(stored[0]).toMatchObject({ type: "dividend", exDate: "2025-03-06", payDate: "2025-03-27", currency: "AUD" });
    expect(stored[0]!.type === "dividend" && stored[0]!.frankingPercent?.toString()).toBe("100");

    // Checked: the next run that week has nothing to do; the range then starts 30 days before.
    calls = [];
    const again = await t.jobs.enqueue({ type: SYNC_CORPORATE_ACTIONS_JOB, payload: { day: "2026-12-13", n: 2 } });
    await t.run.runOnce();
    expect(calls).toEqual([]);
    expect((await t.jobs.get(again.job.id))?.result).toMatchObject({ upToDate: 1, fetched: 0 });
    const [target] = await corporateActionsRepository(db).syncTargets("eodhd");
    expect(corporateActionRange(target!, plainDate("2026-12-20"))).toEqual({ from: "2026-11-12", to: "2026-12-19" });
  });
});

describe("US shares from their own source (D-197)", () => {
  let usId: string;
  beforeEach(async () => {
    const added = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'USJ', 'Test USJ', 'stock', currency from exchanges where code = 'NASDAQ' returning id`);
    usId = added.rows[0]!.id;
    await dataQualityRepository(db).reconcile(usId, [{ securityId: usId, check: "price_jump", subjectDate: plainDate("2026-12-09"), detail: "Made up" }], new Date());
  });

  it("reads them on a weekday too, and leaves the ASX ones for Sunday", async () => {
    const t = runner({ us: { status: 200 } });
    const { job } = await t.jobs.enqueue({ type: SYNC_CORPORATE_ACTIONS_JOB, payload: { day: "2026-12-10" } });
    expect(await t.run.runOnce()).toMatchObject({ status: "succeeded" });
    expect(calls).toEqual(["/tiingo/daily/USJ/prices"]);
    expect((await t.jobs.get(job.id))?.result).toMatchObject({ usCalls: 1, fetched: 1, waiting: 1, results: { USJ: { status: "stored", actions: 2, from: "2026-12-02" } } });
    const stored = await corporateActionsRepository(db).listForSecurities([usId]);
    expect(stored.map((a) => [a.type, a.exDate, a.provider])).toEqual([["dividend", "2026-12-08", "tiingo"], ["split", "2026-12-09", "tiingo"]]);
  });

  it("goes back to the first source on Sunday when the key is refused", async () => {
    const t = runner({ us: { status: 401 } });
    for (const n of [1, 2]) {
      await t.jobs.enqueue({ type: SYNC_CORPORATE_ACTIONS_JOB, payload: { day: "2026-12-13", n } });
      await t.run.runOnce();
    }
    expect(calls).toContain("/api/div/HLD.AU");
    expect(calls).toContain("/tiingo/daily/USJ/prices");
  });

  it("counts a split that two sources report once", async () => {
    const repo = corporateActionsRepository(db);
    const split = { type: "split" as const, exDate: plainDate("2026-12-09"), from: toDecimal(1), to: toDecimal(3) };
    for (const provider of ["eodhd", "tiingo"]) await repo.upsert(usId, [split], { provider, licence: "personal", retrievedAt: new Date() });
    expect(await repo.listForSecurities([usId])).toHaveLength(1);
  });
});

describe("corporate actions point-in-time (review T5)", () => {
  it("keeps a provider's correction as a new version and the original for earlier reads", async () => {
    const repo = corporateActionsRepository(db);
    const securityId = ids.get("WAT")!;
    const dividend = (amount: string) => ({ type: "dividend" as const, exDate: plainDate("2025-08-20"), payDate: plainDate("2025-09-10"), amount: toDecimal(amount), currency: currency("AUD"), frankingPercent: toDecimal(100) });
    const at = (iso: string) => ({ provider: "eodhd", licence: "personal" as const, retrievedAt: new Date(iso) });

    expect(await repo.upsert(securityId, [dividend("0.50")], at("2026-12-01T00:00:00Z"))).toBe(1);
    expect(await repo.upsert(securityId, [dividend("0.5000")], at("2026-12-08T00:00:00Z"))).toBe(0); // same figure
    expect(await repo.upsert(securityId, [dividend("0.55")], at("2026-12-15T00:00:00Z"))).toBe(1); // corrected

    const amount = (rows: Awaited<ReturnType<typeof repo.listForSecurities>>) => rows.map((a) => (a.type === "dividend" ? a.amount.toString() : null));
    expect(amount(await repo.listForSecurities([securityId]))).toEqual(["0.55"]);
    expect(amount(await repo.listForSecurities([securityId], { asOf: new Date("2026-12-10T00:00:00Z") }))).toEqual(["0.5"]);
    expect(amount(await repo.listForSecurities([securityId], { asOf: new Date("2026-11-30T00:00:00Z") }))).toEqual([]);
  });
});

