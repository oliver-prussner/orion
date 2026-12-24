import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { coverageRepository } from "@/core/db/repositories/coverage";
import { pricesRepository } from "@/core/db/repositories/prices";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { createTestDatabase, createUser } from "./test-database";

// Made-up securities only (issue #253).
const ALICE = "00000000-0000-4000-8000-00000000c0a1";
const BOB = "00000000-0000-4000-8000-00000000c0b2";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let ids: Record<string, string>;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney')`);
  const secs = await client.query<{ id: string; ticker: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select id, t, t || ' Ltd', 'stock', 'AUD' from exchanges, (values ('WAT'), ('RES'), ('PIN'), ('UNI')) v(t)
     where code = 'TST' returning id, ticker`,
  );
  ids = Object.fromEntries(secs.rows.map((r) => [r.ticker, r.id]));
  const [list] = (await client.query<{ id: string }>(`insert into watchlists (user_id, name) values ($1, 'Ideas') returning id`, [ALICE])).rows;
  for (const t of ["WAT", "RES", "UNI"]) await client.query(`insert into watchlist_items (user_id, watchlist_id, security_id) values ($1, $2, $3)`, [ALICE, list!.id, ids[t]]);
  await client.query(`insert into research_reports (user_id, security_id) values ($1, $2)`, [ALICE, ids.RES]);
});

describe("coverage tiers (#253)", () => {
  it("works tiers out from watchlists and research, lets ollie pin one, and audits pins", async () => {
    const repo = coverageRepository(db, ALICE);
    expect((await repo.forSecurity(ids.WAT!)).tier).toBe("monitored");
    expect((await repo.forSecurity(ids.RES!)).tier).toBe("covered");
    expect((await repo.forSecurity(ids.PIN!)).tier).toBe("universe");

    await repo.pin(ids.PIN!, "covered");
    await repo.pin(ids.UNI!, "universe");
    expect(await repo.forSecurity(ids.PIN!)).toEqual({ tier: "covered", pinned: true, reason: "Set by hand" });
    expect((await repo.forSecurity(ids.UNI!)).tier).toBe("universe");
    // Another user's tiers are their own.
    expect((await coverageRepository(db, BOB).forSecurity(ids.PIN!)).tier).toBe("universe");

    await repo.pin(ids.PIN!, null);
    expect((await repo.forSecurity(ids.PIN!)).tier).toBe("universe");
    const audit = await client.query<{ action: string }>(`select action from audit_log where entity_type = 'coverage_tiers' and user_id = $1 order by created_at, id`, [ALICE]);
    expect(audit.rows.map((r) => r.action).sort()).toEqual(["create", "create", "delete"]);
  });

  it("orders price syncs by tier: covered before watched, universe pins last", async () => {
    const order = (await pricesRepository(db).syncTargets("eodhd")).map((t) => t.ticker);
    expect(order).toEqual(["RES", "WAT", "UNI"]);
  });

  it("limits statement sync targets to one user's companies when asked (D-053)", async () => {
    const [bobList] = (await client.query<{ id: string }>(`insert into watchlists (user_id, name) values ($1, 'Bob') returning id`, [BOB])).rows;
    await client.query(`insert into watchlist_items (user_id, watchlist_id, security_id) values ($1, $2, $3)`, [BOB, bobList!.id, ids.PIN]);
    const tickers = async (userId?: string) => (await financialStatementsRepository(db).syncTargets("financial-filings", ["TST"], { userId })).map((t) => t.ticker).sort();
    expect(await tickers()).toEqual(["PIN", "RES", "UNI", "WAT"]);
    expect(await tickers(ALICE)).toEqual(["RES", "UNI", "WAT"]);
    expect(await tickers(BOB)).toEqual(["PIN"]);
  });
});
