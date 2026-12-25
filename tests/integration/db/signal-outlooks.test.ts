import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { pricesRepository } from "@/core/db/repositories/prices";
import { signalOutlooksRepository } from "@/core/db/repositories/signal-outlooks";
import { universeRepository } from "@/core/db/repositories/universe";
import { plainDate, toDecimal } from "@/core/finance";
import { loadSignalTrackRecord, recordSignalOutlooks, signalRecordRows } from "@/core/research/signal-outlooks";
import type { Signal } from "@/core/research/signals";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up securities and prices only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let priced: string;
let bare: string;

const security = async (ticker: string) =>
  (await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, $1, 'Made-up', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`, [ticker])).rows[0]!.id;
const signal: Signal = { kind: "short_interest_rising", direction: "warning", summary: "Made-up: shorts rose.", firstAvailableOn: plainDate("2026-06-01"), card: {} };
const prices = (id: string, from: string, days: number, value: string) =>
  client.query(
    `insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at)
     select $1, $2::date + n, $4::numeric, 'AUD', 'a', 'personal', now() from generate_series(0, $3::int - 1) n`,
    [id, from, days, value],
  );
const recordedAgo = (id: string, on: string) => client.query(`update idea_signals set created_at = $2::timestamptz where security_id = $1`, [id, `${on}T00:00:00Z`]);

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  [priced, bare] = [await security("SOA"), await security("SOB")];
  // A price that alternates between 10 and 10.10 has a small, measurable volatility.
  await client.query(
    `insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at)
     select $1, '2026-03-01'::date + n, 10 + (n % 2) * 0.10, 'AUD', 'a', 'personal', now() from generate_series(0, 90) n`,
    [priced],
  );
  for (const id of [priced, bare]) await ideasRepository(db, ALICE).recordSignal(id, signal, "test:1", plainDate("2026-06-01"));
  await client.query(`alter table idea_signals disable trigger user`);
  await recordedAgo(priced, "2026-06-01");
  await recordedAgo(bare, "2026-06-01");
  await client.query(`alter table idea_signals enable trigger user`);
});

describe("signal outlooks", () => {
  it("writes an estimate once, and waits for prices before assuming a volatility", async () => {
    expect(await recordSignalOutlooks(db, ALICE, plainDate("2026-06-02"))).toEqual({ recorded: 1, waiting: 1 });
    expect(await recordSignalOutlooks(db, ALICE, plainDate("2026-06-08"))).toEqual({ recorded: 1, waiting: 0 });
    expect(await recordSignalOutlooks(db, ALICE, plainDate("2026-06-09"))).toEqual({ recorded: 0, waiting: 0 });
    const list = await signalOutlooksRepository(db, ALICE).list();
    expect(list.map((o) => [o.code, o.volatilityBasis, o.madeOn, o.benchmarkLabel])).toEqual([
      ["SOA", "own_prices", "2026-06-02", "ASX 200 (STW)"],
      ["SOB", "assumed", "2026-06-08", "ASX 200 (STW)"],
    ]);
    expect(list[0]!.estimates.map((e) => e.months)).toEqual([1, 3, 6, 12]);
  });

  it("is a permanent record", async () => {
    await expect(client.query(`update signal_outlooks set method = 'x'`)).rejects.toThrow(/immutable/);
    await expect(client.query(`delete from signal_outlooks`)).rejects.toThrow(/immutable/);
  });

  it("keeps each user's estimates to themselves", async () => {
    const bob = signalOutlooksRepository(db, BOB);
    expect(await bob.list()).toEqual([]);
    expect(await bob.waiting()).toEqual([]);
    const [mine] = await signalOutlooksRepository(db, ALICE).list();
    await expect(
      client.query(`insert into signal_outlooks (user_id, signal_id, method, made_on, volatility, volatility_basis, estimates, basis) values ($1, $2, 'x', '2026-06-02', 1, 'assumed', '[]', '{}')`, [BOB, mine!.signalId]),
    ).rejects.toThrow(/does not belong/);
    expect(await asUser(client, BOB, async (tx) => (await tx.query(`select 1 from signal_outlooks`)).rows)).toHaveLength(0);
  });

  it("grades a warning right when the share lagged the index", async () => {
    const bench = (await signalOutlooksRepository(db, ALICE).list())[0]!.benchmarkSecurityId!;
    await prices(bench, "2026-06-03", 40, "100");
    await prices(priced, "2026-06-03", 10, "10");
    await prices(priced, "2026-06-28", 10, "9");
    const row = signalRecordRows((await loadSignalTrackRecord(db, ALICE, plainDate("2026-07-10"))).records).find((r) => r.months === 1)!;
    expect(row).toMatchObject({ measured: 1, right: 1, averageExcess: "-10.0%", missingPrice: 1, note: "Too few to judge (20 needed)" });
  });

  it("starts a US company's estimate from Orion's test on companies its size", async () => {
    const us = (await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'SO.C', 'Made-up US', 'stock', 'USD' from exchanges where code = 'NASDAQ' returning id`)).rows[0]!.id;
    const universe = universeRepository(db);
    await universe.saveCompanies([{ cik: "1", name: "Made-up US", ticker: "SO-C", exchange: "Nasdaq" }], new Date("2026-05-01T00:00:00Z"));
    const figure = { cik: "1", metric: "diluted_shares", concept: "x", period: "CY2025", periodEnd: "2025-12-31", value: "100000000", accession: "1" };
    await universe.saveFigures([figure], new Date("2026-05-01T00:00:00Z"));
    // 100 million shares at $25 is $2.5 billion; a 1-for-10 reverse split since makes it 10 million, $250 million.
    const price = (from: string) =>
      client.query(`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) select $1, $2::date + n, 25 + (n % 2), 'USD', 'a', 'personal', now() from generate_series(0, 80) n`, [us, from]);
    await price("2026-04-01");
    const late: Signal = { ...signal, kind: "late_report" };
    const estimate = async (reference: string) => {
      await ideasRepository(db, ALICE).recordSignal(us, late, reference, plainDate("2026-06-10"));
      expect(await recordSignalOutlooks(db, ALICE, plainDate("2026-06-10"))).toEqual({ recorded: 1, waiting: 0 });
      return (await signalOutlooksRepository(db, ALICE).list(us)).at(-1)!;
    };
    const large = await estimate("late:1");
    expect(large.basis.backtest?.summary).toContain("US$2 billion or more");
    expect(large.estimates.at(-1)!.expected.toString()).toBe("-0.1153");
    await corporateActionsRepository(db).upsert(us, [{ type: "split", exDate: plainDate("2026-03-01"), from: toDecimal(10), to: toDecimal(1) }], { provider: "eodhd", licence: "personal", retrievedAt: new Date("2026-05-01T00:00:00Z") });
    expect((await estimate("late:2")).basis.backtest?.summary).toContain("under US$300 million");
    // ASX signals are untested, so they keep the study.
    expect((await signalOutlooksRepository(db, ALICE).list(priced))[0]!.basis.backtest).toBeUndefined();
  });

  it("asks for prices of a signalled share only while one is needed", async () => {
    const targets = (await pricesRepository(db).syncTargets("a")).map((t) => t.ticker);
    // SOB has no close at all; the index is always wanted.
    expect(targets).toContain("SOB");
    expect(targets).toContain("STW");
  });
});
