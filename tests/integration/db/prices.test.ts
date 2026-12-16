import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { pricesRepository } from "@/core/db/repositories/prices";
import { currency, plainDate, toDecimal } from "@/core/finance";
import type { PriceBar } from "@/core/marketdata/types";
import { createTestDatabase } from "./test-database";

// Made-up securities and prices.
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let a: string;
let b: string;

const bar = (date: string, close: string): PriceBar => ({
  date: plainDate(date),
  open: null,
  high: null,
  low: null,
  close: toDecimal(close),
  adjustedClose: null,
  volume: null,
  currency: currency("AUD"),
});

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  const secs = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select id, t, 'Test ' || t, 'stock', 'AUD' from exchanges, (values ('PRA'), ('PRB')) v(t) where code = 'ASX' returning id`,
  );
  [a, b] = secs.rows.map((r) => r.id) as [string, string];
  const repo = pricesRepository(db);
  await repo.upsert(a, [bar("2025-01-02", "10"), bar("2025-01-03", "11"), bar("2025-01-06", "12")], { provider: "fake", licence: "personal", retrievedAt: new Date("2025-01-07T00:00:00Z") });
  // A second provider with a later retrieval wins for the same day.
  await repo.upsert(a, [bar("2025-01-03", "11.5")], { provider: "other", licence: "personal", retrievedAt: new Date("2025-01-08T00:00:00Z") });
  await repo.upsert(b, [bar("2025-01-02", "5")], { provider: "fake", licence: "personal", retrievedAt: new Date("2025-01-07T00:00:00Z") });
});

describe("pricesRepository", () => {
  it("only rewrites rows whose values changed", async () => {
    const repo = pricesRepository(db);
    const source = { provider: "fake", licence: "personal" as const, retrievedAt: new Date("2025-01-09T00:00:00Z") };
    expect(await repo.upsert(b, [bar("2025-01-02", "5")], source)).toBe(0);
    expect(await repo.upsert(b, [bar("2025-01-02", "5.01")], source)).toBe(1);
    await repo.upsert(b, [bar("2025-01-02", "5")], source);
  });

  it("returns the latest close per security, optionally as at a date", async () => {
    const repo = pricesRepository(db);
    const latest = await repo.latestCloses([a, b]);
    expect(latest.get(a)).toMatchObject({ date: "2025-01-06", provider: "fake" });
    expect(latest.get(a)!.close.toString()).toBe("12");
    const asAt = await repo.latestCloses([a], plainDate("2025-01-05"));
    expect(asAt.get(a)).toMatchObject({ date: "2025-01-03", provider: "other" });
    expect((await repo.latestCloses([a], plainDate("2025-01-01"))).size).toBe(0);
  });

  it("returns closes in a window with the opening close carried in", async () => {
    const rows = await pricesRepository(db).closesBetween([a, b], plainDate("2025-01-03"), plainDate("2025-01-05"));
    expect(rows.map((r) => [r.securityId === a ? "A" : "B", r.date, r.close.toString()])).toEqual([
      ...(a < b
        ? [
            ["A", "2025-01-02", "10"],
            ["A", "2025-01-03", "11.5"],
            ["B", "2025-01-02", "5"],
          ]
        : [
            ["B", "2025-01-02", "5"],
            ["A", "2025-01-02", "10"],
            ["A", "2025-01-03", "11.5"],
          ]),
    ]);
  });
});
