import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { plainDate, toDecimal as d } from "@/core/finance";
import { expectedReturnsNow } from "@/core/portfolio";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { createTestDatabase, createUser } from "./test-database";

// Made-up security, valuation and prices (issue #194).
const ALICE = "00000000-0000-4000-8000-0000000001a4";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let valued: string;
let unvalued: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice-opportunity@example.com");
  const secs = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select id, t, n, 'stock', 'AUD' from exchanges, (values ('OPA', 'Opportunity A Ltd'), ('OPB', 'Opportunity B Ltd')) v(t, n)
     where code = 'ASX' order by t returning id`,
  );
  [valued, unvalued] = secs.rows.map((r) => r.id) as [string, string];
  // The example valuation compares with a price of 12 on 2026-12-15.
  await valuationsRepository(db, ALICE).saveVersion({ securityId: valued, asOf: plainDate("2026-12-16"), inputs: exampleValuationInputs, dataSnapshot: { source: "test" } });
});

const close = (securityId: string, date: string, value: string) =>
  client.query(`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) values ($1, $2, $3, 'AUD', 'test', 'personal', now())`, [
    securityId,
    date,
    value,
  ]);

describe("expectedReturnsNow", () => {
  it("uses the valuation's own price until a newer close arrives, then moves to it", async () => {
    const before = (await expectedReturnsNow(db, ALICE, [valued, unvalued], plainDate("2026-12-18"))).get(valued)!;
    expect(before).toMatchObject({ rebased: false, versionNumber: 1, priceDate: "2026-12-15", reason: null });
    const stored = (await valuationsRepository(db, ALICE).latestExpectedReturns([valued])).get(valued)!;
    expect(before.expectedReturn!.equals(stored.expectedYearlyReturn![3]!)).toBe(true);

    await close(valued, "2026-12-18", "15");
    const now = await expectedReturnsNow(db, ALICE, [valued, unvalued], plainDate("2026-12-18"));
    expect(now.has(unvalued)).toBe(false);
    const after = now.get(valued)!;
    expect(after).toMatchObject({ rebased: true, priceDate: "2026-12-18" });
    // (1 + r) × (12 / 15)^(1/3) − 1, and the bear value 12 × (1 − 0.450758…) = 6.590909… measured from 15.
    const expected = d(1).plus(stored.expectedYearlyReturn![3]!).times(d("0.8").pow(d(1).dividedBy(3))).minus(1);
    expect(after.expectedReturn!.toFixed(10)).toBe(expected.toFixed(10));
    expect(after.expectedReturn!.lessThan(stored.expectedYearlyReturn![3]!)).toBe(true);
    expect(after.downside!.toFixed(6)).toBe("0.560606");
  });
});
