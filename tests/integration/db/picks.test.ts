import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { pickRecordsRepository, type NewPickRecord } from "@/core/db/repositories/pick-records";
import { plainDate, toDecimal } from "@/core/finance";
import { loadPicksTrackRecord, mondayOf, picksTrackRecordSummary, recordWeeklyPicks, trackRecordLine } from "@/core/research/picks";
import { createTestDatabase, createUser } from "./test-database";

// Made-up securities and prices only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let win: string;
let lose: string;
let bench: string;

const security = async (ticker: string, type = "stock") =>
  (await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, $1, $1 || ' (made-up)', $2, 'AUD' from exchanges where code = 'ASX' returning id`, [ticker, type])).rows[0]!.id;
const price = (id: string, date: string, close: string) =>
  client.query(`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) values ($1, $2, $3, 'AUD', 'a', 'personal', now())`, [id, date, close]);

const row = (securityId: string, rank: number, over: Partial<NewPickRecord> = {}): NewPickRecord => ({
  rank,
  securityId,
  followed: "found",
  opportunityScore: toDecimal("70"),
  action: "buy_candidate",
  confidence: "B",
  price: toDecimal("10"),
  priceDate: plainDate("2026-01-02"),
  currency: "AUD",
  buyBelow: toDecimal("11"),
  riskRating: 3,
  topReason: "Strongest: Expected return",
  bearCase: "Prices fall",
  killCriterion: "Margin: below 10%",
  benchmarkSecurityId: bench,
  benchmarkLabel: "ASX 200 (STW)",
  ...over,
});

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  [win, lose, bench] = [await security("PKW"), await security("PKL"), await security("PKB", "etf")];
  await price(bench, "2026-01-02", "50");
  await price(bench, "2026-04-02", "52");
  await price(win, "2026-04-01", "12");
  await price(lose, "2026-04-02", "9");
});

describe("pick records", () => {
  it("records a week once and keeps rows immutable", async () => {
    const repo = pickRecordsRepository(db, ALICE);
    const week = plainDate("2026-01-05");
    expect(await repo.recordWeek(week, [row(win, 1), row(lose, 2)])).toBe(2);
    expect(await repo.hasWeek(week)).toBe(true);
    expect(await repo.recordWeek(week, [row(win, 1)])).toBe(0);
    await expect(client.query(`update pick_records set price = 1`)).rejects.toThrow(/immutable/);
    await expect(client.query(`delete from pick_records`)).rejects.toThrow(/immutable/);
    expect((await repo.list()).map((r) => [r.code, r.rank, r.entryPrice.toString()])).toEqual([
      ["PKW", 1, "10"],
      ["PKL", 2, "10"],
    ]);
  });

  it("keeps each user's pick records to themselves", async () => {
    const week = plainDate("2026-01-05");
    const carol = "00000000-0000-4000-8000-00000000000c";
    await createUser(client, carol, "carol-picks@example.com");
    const other = pickRecordsRepository(db, carol);
    expect(await pickRecordsRepository(db, ALICE).hasWeek(week)).toBe(true);
    expect(await other.hasWeek(week)).toBe(false);
    expect(await other.list()).toEqual([]);
    // Carol records her own week; Alice's rows are untouched and still hers alone.
    expect(await other.recordWeek(week, [row(win, 1)])).toBe(1);
    expect((await other.list()).map((r) => r.code)).toEqual(["PKW"]);
    expect((await pickRecordsRepository(db, ALICE).list()).map((r) => r.code)).toEqual(["PKW", "PKL"]);
  });

  it("measures the record on stored prices (hand-worked) and never shows another user's picks", async () => {
    const view = await loadPicksTrackRecord(db, ALICE, plainDate("2026-08-01"));
    const three = view.horizons.find((h) => h.months === 3)!;
    // PKW +20%, PKL -10%; benchmark +4% for both: one hit of two, average +5%.
    expect(three).toMatchObject({ measured: 2, compared: 2, hits: 1 });
    expect(three.averageReturn?.toString()).toBe("0.05");
    const summary = picksTrackRecordSummary(view);
    expect(summary.horizons[0]).toMatchObject({ hitRate: "50%", averageReturn: "+5.0%", averageBenchmarkReturn: "+4.0%", averageExcess: "+1.0 points" });
    expect(summary.misses).toEqual([
      expect.objectContaining({ code: "PKL", months: 3, pickReturn: "-10.0%", benchmarkReturn: "+4.0%", excess: "-14.0 points", bearCase: "Prices fall", provenWrongIf: "Margin: below 10%" }),
    ]);
    expect(trackRecordLine(summary)).toBe("Picks track record (3 months): 1 of 2 beat their benchmark (50%), average +5.0% against +4.0%.");
    expect((await loadPicksTrackRecord(db, BOB, plainDate("2026-08-01"))).picks).toBe(0);
  });

  it("records nothing for a user with no picks", async () => {
    expect(await recordWeeklyPicks(db, BOB, plainDate("2026-12-21"))).toBe(0);
    expect(mondayOf(plainDate("2026-12-20"))).toBe("2026-12-14");
    expect(mondayOf(plainDate("2026-12-21"))).toBe("2026-12-21");
  });
});
