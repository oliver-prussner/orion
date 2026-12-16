import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnonymous, asUser, createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
let client: PGlite;
let securityId: string;

beforeAll(async () => {
  ({ client } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  const ex = await client.query<{ id: string }>(
    `insert into exchanges (code, mic, name, country, currency, time_zone)
     values ('ASX', 'XASX', 'Australian Securities Exchange', 'AU', 'AUD', 'Australia/Sydney') returning id`,
  );
  // Made-up security for tests; real holdings never go in the repository.
  const sec = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     values ($1, 'TST', 'Test Resources Ltd', 'stock', 'AUD') returning id`,
    [ex.rows[0]!.id],
  );
  securityId = sec.rows[0]!.id;
});

const insertPrice = (close: string, extra: { high?: string; low?: string; date?: string } = {}) =>
  client.query(
    `insert into prices_daily (security_id, date, high, low, close, currency, provider, licence, retrieved_at)
     values ($1, $2, $3, $4, $5, 'AUD', 'test', 'personal', now())`,
    [securityId, extra.date ?? "2026-12-15", extra.high ?? null, extra.low ?? null, close],
  );

describe("market data schema", () => {
  it("stores prices exactly as numeric, returned as strings", async () => {
    await insertPrice("0.3950", { high: "0.41", low: "0.385" });
    const row = await client.query<{ close: string }>("select close from prices_daily where security_id = $1", [securityId]);
    expect(row.rows[0]?.close).toBe("0.3950");
  });

  it("rejects a second price for the same security, day and provider", async () => {
    await expect(insertPrice("0.40")).rejects.toThrow(/prices_daily_security_date_provider_uq/);
  });

  it("rejects negative prices and high below low", async () => {
    await expect(insertPrice("-1", { date: "2026-12-14" })).rejects.toThrow(/prices_daily_non_negative/);
    await expect(insertPrice("1", { date: "2026-12-13", high: "1", low: "2" })).rejects.toThrow(/prices_daily_high_low/);
  });

  it("validates FX rates", async () => {
    const insertFx = (base: string, quote: string, rate: string) =>
      client.query(
        `insert into fx_rates_daily (base, quote, date, rate, provider, licence, retrieved_at)
         values ($1, $2, '2026-12-15', $3, 'test', 'public', now())`,
        [base, quote, rate],
      );
    await insertFx("USD", "AUD", "1.5234");
    await expect(insertFx("AUD", "AUD", "1")).rejects.toThrow(/fx_rates_daily_distinct/);
    await expect(insertFx("USD", "NZD", "0")).rejects.toThrow(/fx_rates_daily_positive/);
    await expect(insertFx("usd", "NZD", "1")).rejects.toThrow(/fx_rates_daily_currency_format/);
  });

  it("allows a ticker to be reused once the old listing is delisted", async () => {
    const ex = await client.query<{ id: string }>("select id from exchanges where code = 'ASX'");
    const exchangeId = ex.rows[0]!.id;
    await expect(
      client.query(`insert into securities (exchange_id, ticker, name, type, currency) values ($1, 'TST', 'Dup', 'stock', 'AUD')`, [exchangeId]),
    ).rejects.toThrow(/securities_active_ticker_uq/);
    await client.query(`update securities set status = 'delisted', delisted_on = '2026-12-01' where id = $1`, [securityId]);
    await client.query(`insert into securities (exchange_id, ticker, name, type, currency) values ($1, 'TST', 'New Test Ltd', 'stock', 'AUD')`, [exchangeId]);
  });

  it("signed-in users can read market data but not change it", async () => {
    const read = await asUser(client, ALICE, (tx) => tx.query("select * from prices_daily"));
    expect(read.rows.length).toBeGreaterThan(0);
    const update = await asUser(client, ALICE, (tx) => tx.query("update prices_daily set close = '9'"));
    expect(update.affectedRows).toBe(0);
    await expect(
      asUser(client, ALICE, (tx) =>
        tx.query(
          `insert into fx_rates_daily (base, quote, date, rate, provider, licence, retrieved_at) values ('GBP', 'AUD', '2026-12-15', '2', 'x', 'public', now())`,
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("anonymous requests cannot read market data", async () => {
    const read = await asAnonymous(client, (tx) => tx.query("select * from prices_daily"));
    expect(read.rows).toHaveLength(0);
  });
});
