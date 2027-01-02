import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { fxRatesRepository } from "@/core/db/repositories/fx-rates";
import { journalRepository } from "@/core/db/repositories/journal";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { pricesRepository } from "@/core/db/repositories/prices";
import { currency, plainDate, toDecimal } from "@/core/finance";
import type { PriceBar } from "@/core/marketdata/types";
import { loadDecisionScores } from "@/modules/research/services/decision-scores";
import { createTestDatabase, createUser } from "./test-database";

// Made-up securities and prices; real holdings never go in the repository.
const ALICE = "00000000-0000-4000-8000-00000000000a";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const ids: Record<string, string> = {};

const bar = (date: string, close: string, inCurrency = "AUD"): PriceBar => ({ date: plainDate(date), open: null, high: null, low: null, close: toDecimal(close), adjustedClose: null, volume: null, currency: currency(inCurrency) });
const source = { provider: "fake" as const, licence: "personal" as const, retrievedAt: new Date("2026-06-01T00:00:00Z") };

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  for (const code of ["DSA", "DSB", "IDX"]) {
    const r = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, $1, 'Made-up', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`, [code]);
    ids[code] = r.rows[0]!.id;
  }
  const prices = pricesRepository(db);
  await prices.upsert(ids.DSA!, [bar("2026-01-02", "10"), bar("2026-06-01", "12")], source);
  await prices.upsert(ids.DSB!, [bar("2026-01-02", "10"), bar("2026-06-01", "9")], source);
  await prices.upsert(ids.IDX!, [bar("2026-01-02", "100"), bar("2026-06-01", "104")], source);
  // A 50c dividend on DSA: 12 + 0.5 from 10 = 25% total return.
  await corporateActionsRepository(db).upsert(ids.DSA!, [{ type: "dividend", exDate: plainDate("2026-03-01"), payDate: null, amount: toDecimal("0.5"), currency: currency("AUD"), frankingPercent: null }], source);
});

/** The Sunday job's record that these securities' dividends were read from the start of 2026. */
async function readDividends(codes: readonly string[]) {
  const job = await client.query<{ id: string }>("insert into jobs (type, payload, status) values ('sync-corporate-actions', $1, 'succeeded') returning id", [{ day: "2026-05-31" }]);
  for (const code of codes) await client.query("insert into job_steps (job_id, step_key, result) values ($1, $2, $3)", [job.rows[0]!.id, ids[code], { status: "stored", from: "2026-01-01" }]);
}

describe("loadDecisionScores", () => {
  it("waits without a benchmark", async () => {
    await journalRepository(db, ALICE).recordDecision({ securityId: ids.DSA!, action: "buy", decidedOn: "2026-01-02", reasons: "Made-up reason." });
    const s = await loadDecisionScores(db, ALICE, plainDate("2026-06-02"));
    expect(s.benchmark).toBeNull();
    expect(s.rows[0]).toMatchObject({ status: "waiting", reason: "Orion has no index fund to compare with" });
  });

  it("compares with the ASX 200 fund when no account has a benchmark, in Australian dollars (D-208)", async () => {
    const BOB = "00000000-0000-4000-8000-00000000000b";
    await createUser(client, BOB, "bob@example.com");
    const add = async (exchange: string, ticker: string, type: string, inCurrency: string) =>
      (await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, $1, 'Made-up', $2, $3 from exchanges where code = $4 returning id`, [ticker, type, inCurrency, exchange])).rows[0]!.id;
    const [fund, us] = [await add("ASX", "STW", "etf", "AUD"), await add("NASDAQ", "DSU", "stock", "USD")];
    await pricesRepository(db).upsert(fund, [bar("2026-01-02", "100"), bar("2026-06-01", "104")], source);
    await pricesRepository(db).upsert(us, [bar("2026-01-02", "10", "USD"), bar("2026-06-01", "11", "USD")], source);
    await journalRepository(db, BOB).recordDecision({ securityId: us, action: "buy", decidedOn: "2026-01-02", reasons: "Made-up reason." });
    const row = async () => {
      const s = await loadDecisionScores(db, BOB, plainDate("2026-06-02"));
      expect(s.benchmark).toBe("ASX:STW");
      return s.rows[0]!;
    };
    expect(await row()).toMatchObject({ status: "waiting", reason: "no USD to AUD exchange rate for 2 Jan 2026" });
    const rate = (date: string, value: string) => ({ base: currency("AUD"), quote: currency("USD"), date: plainDate(date), rate: toDecimal(value) });
    await fxRatesRepository(db).upsert([rate("2026-01-02", "0.64"), rate("2026-06-01", "0.80")], source);
    const r = await row();
    if (r.status !== "scored") throw new Error(`expected scored, got ${r.reason}`);
    // US$10 at 0.64 was A$15.625; US$11 at 0.80 is A$13.75: down 12%, though the share rose 10% in US dollars.
    expect(r.score.securityReturn.toFixed(6)).toBe("-0.120000");
    expect(r.score.helped).toBe(false);
  });

  it("scores buys and passes against the account benchmark", async () => {
    const portfolio = portfolioRepository(db, ALICE);
    const account = await portfolio.createAccount({ name: "Made-up", baseCurrency: "AUD" });
    await portfolio.setBenchmark(account.id, ids.IDX!);
    await journalRepository(db, ALICE).recordDecision({ securityId: ids.DSB!, action: "pass", decidedOn: "2026-01-03", reasons: "Made-up reason." });
    // Only the company's dividends are read so far, so neither side counts them (D-122): 12 from 10 is 20%.
    await readDividends(["DSA"]);
    const early = (await loadDecisionScores(db, ALICE, plainDate("2026-06-02"))).rows.find((r) => r.security === "ASX:DSA")!;
    expect(early.status === "scored" && early.score.securityReturn.toString()).toBe("0.2");
    await readDividends(["DSB", "IDX"]);
    const s = await loadDecisionScores(db, ALICE, plainDate("2026-06-02"));
    expect(s.benchmark).toBe("ASX:IDX");
    const byCode = Object.fromEntries(s.rows.map((r) => [r.security, r]));
    const buy = byCode["ASX:DSA"]!;
    const pass = byCode["ASX:DSB"]!;
    if (buy.status !== "scored" || pass.status !== "scored") throw new Error("expected both scored");
    // Buy: 25% against 4%. Pass: -10% against 4% (the close on 2026-01-02 is used for 2026-01-03).
    expect(buy.score.securityReturn.toString()).toBe("0.25");
    expect(buy.score.benchmarkReturn.toString()).toBe("0.04");
    expect(buy.score.helped).toBe(true);
    expect(pass.score.securityReturn.toString()).toBe("-0.1");
    expect(pass.score.helped).toBe(true);
    expect(s.summary).toMatchObject({ scored: 2, helped: 2 });
    expect(buy.score.friction).toBeNull();
  });

  it("counts the brokerage of the trade that carried out a buy (#256)", async () => {
    const portfolio = portfolioRepository(db, ALICE);
    const [account] = await portfolio.listAccounts();
    // Made-up trade five days after the decision: 20 on 1,000 = 2% brokerage; a trade after 14 days is ignored.
    await portfolio.addTransaction({ accountId: account!.id, type: "buy", tradeDate: "2026-01-07", securityId: ids.DSA!, quantity: "100", price: "10", amount: "1000", fees: "20", currency: "AUD" });
    await portfolio.addTransaction({ accountId: account!.id, type: "buy", tradeDate: "2026-02-01", securityId: ids.DSA!, quantity: "100", price: "10", amount: "1000", fees: "500", currency: "AUD" });
    const s = await loadDecisionScores(db, ALICE, plainDate("2026-06-02"));
    const buy = s.rows.find((r) => r.security === "ASX:DSA")!;
    if (buy.status !== "scored") throw new Error("expected scored");
    expect(buy.score.friction!.toString()).toBe("0.02");
    // 25% - 4% - 2% = 19 points: still helped.
    expect(buy.score.netExcessReturn.toString()).toBe("0.19");
    expect(buy.score.helpedNet).toBe(true);
    expect(s.summary).toMatchObject({ helped: 2, helpedNet: 2 });
  });

  it("counts the capital gains tax a sell crystallised at ollie's own rate, only once a rate is set (#256)", async () => {
    const portfolio = portfolioRepository(db, ALICE);
    const [account] = await portfolio.listAccounts();
    const prices = pricesRepository(db);
    await prices.upsert(ids.DSA!, [bar("2026-03-02", "12")], source);
    await prices.upsert(ids.IDX!, [bar("2026-03-02", "102")], source);
    await journalRepository(db, ALICE).recordDecision({ securityId: ids.DSA!, action: "sell", decidedOn: "2026-03-02", reasons: "Made-up reason." });
    // Made-up sale of the first parcel (cost 1,000 + 20 brokerage): 1,200 - 10 = 1,190 proceeds, 170 gain, held under a year.
    await portfolio.addTransaction({ accountId: account!.id, type: "sell", tradeDate: "2026-03-03", securityId: ids.DSA!, quantity: "100", price: "12", amount: "1200", fees: "10", currency: "AUD" });
    const sellRow = async () => {
      const s = await loadDecisionScores(db, ALICE, plainDate("2026-06-02"));
      const r = s.rows.find((x) => x.decision.action === "sell")!;
      if (r.status !== "scored") throw new Error(`expected scored, got ${r.reason}`);
      return { s, r };
    };
    const before = await sellRow();
    expect(before.s.taxRatePercent).toBeNull();
    expect(before.r.costs.tax).toBeNull();
    await investmentPolicyRepository(db, ALICE).saveVersion({
      goals: "Made-up goals",
      horizonYears: 10,
      maxPositionPercent: null,
      maxSectorPercent: null,
      maxSpeculativePercent: null,
      requiredReturnPercent: "10",
      marginalTaxRatePercent: "37",
      otherRules: null,
      changeSummary: "Made-up rate",
    });
    const after = await sellRow();
    // 170 x 37% = 62.9 on 1,190 of proceeds = 5.2857%.
    expect(after.r.costs.tax!.toFixed(6)).toBe("0.052857");
    expect(after.r.costs.brokerage!.toFixed(6)).toBe("0.008333");
    expect(after.r.score.friction!.toFixed(6)).toBe("0.061190");
  });
});
