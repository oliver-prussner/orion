import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { sectorFillTargets, sectorsRepository, sharedSectorsRepository, type Sector } from "@/core/db/repositories/sectors";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up securities only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let aaa: string;
let bbb: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney')`);
  const secs = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select id, t, n, 'stock', 'AUD' from exchanges, (values ('AAA', 'Alpha Ltd'), ('BBB', 'Beta Ltd')) v(t, n)
     where code = 'TST' order by t returning id`,
  );
  [aaa, bbb] = secs.rows.map((r) => r.id) as [string, string];
});

describe("sectorsRepository", () => {
  it("sets, changes and clears a sector, auditing each change", async () => {
    const repo = sectorsRepository(db, ALICE);
    await repo.set(aaa, "Materials");
    await repo.set(aaa, "Materials"); // no change, no audit entry
    await repo.set(bbb, "Financials");
    expect([...(await repo.forSecurities([aaa, bbb]))].sort()).toEqual([
      [aaa, "Materials"],
      [bbb, "Financials"],
    ].sort());

    await repo.set(aaa, "Energy");
    await repo.set(bbb, null);
    expect([...(await repo.forSecurities([aaa, bbb]))]).toEqual([[aaa, "Energy"]]);
    expect(await repo.forSecurities([])).toEqual(new Map());

    const audit = await client.query<{ action: string }>(
      `select action from audit_log where entity_type = 'security_sectors' and user_id = $1 order by created_at, id`,
      [ALICE],
    );
    expect(audit.rows.map((r) => r.action).sort()).toEqual(["create", "create", "delete", "update"]);
  });

  it("refuses unknown sectors and keeps sectors per user", async () => {
    await expect(sectorsRepository(db, ALICE).set(aaa, "Crypto" as Sector)).rejects.toThrow(RangeError);
    await expect(client.query(`insert into security_sectors (user_id, security_id, sector) values ($1, $2, 'Crypto')`, [BOB, aaa])).rejects.toThrow();
    expect(await sectorsRepository(db, BOB).forSecurities([aaa])).toEqual(new Map());
    const seen = await asUser(client, BOB, (tx) => tx.query<{ sector: string }>("select sector from security_sectors"));
    expect(seen.rows).toEqual([]);
  });

  it("fills sectors from an import only where none is set, auditing each one", async () => {
    const repo = sectorsRepository(db, BOB);
    await repo.set(aaa, "Energy");
    expect(await repo.fillMissing([{ securityId: aaa, sector: "Materials" }, { securityId: bbb, sector: "Health Care" }], "commsec-watchlist-csv")).toBe(1);
    expect(await repo.fillMissing([{ securityId: bbb, sector: "Materials" }], "commsec-watchlist-csv")).toBe(0);
    expect(await repo.fillMissing([], "commsec-watchlist-csv")).toBe(0);
    expect([...(await repo.forSecurities([aaa, bbb]))].sort()).toEqual([[aaa, "Energy"], [bbb, "Health Care"]].sort());
    const stored = await client.query<{ source: string }>("select source from security_sectors where user_id = $1 and security_id = $2", [BOB, bbb]);
    expect(stored.rows[0]!.source).toBe("commsec-watchlist-csv");
    const audit = await client.query<{ after: { source: string } }>(
      "select after from audit_log where entity_type = 'security_sectors' and user_id = $1 and after->>'source' is not null",
      [BOB],
    );
    expect(audit.rows.map((r) => r.after.source)).toEqual(["commsec-watchlist-csv"]);
    await expect(repo.fillMissing([{ securityId: aaa, sector: "Crypto" as Sector }], "x")).rejects.toThrow(RangeError);
  });

  it("lists followed US securities with a CIK and no shared sector, and a user's own sector wins over the shared one", async () => {
    const CAROL = "00000000-0000-4000-8000-00000000000c";
    await createUser(client, CAROL, "carol@example.com");
    await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('NYSE', 'XNYS', 'New York', 'US', 'USD', 'America/New_York') on conflict (code) do nothing`);
    const us = await client.query<{ id: string }>(
      `insert into securities (exchange_id, ticker, name, type, currency)
       select id, t, n, 'stock', 'USD' from exchanges, (values ('UAA', 'Ua Inc'), ('UBB', 'Ub Inc'), ('UCC', 'Uc Inc')) v(t, n)
       where code = 'NYSE' order by t returning id`,
    );
    const [uaa, ubb, ucc] = us.rows.map((r) => r.id) as [string, string, string];
    await client.query(`insert into security_identifiers (security_id, provider, symbol, valid_from) values ($1, 'sec-edgar', '0000000001', '2026-01-01'), ($2, 'sec-edgar', '0000000002', '2026-01-01')`, [uaa, ubb]);
    const list = await client.query<{ id: string }>(`insert into watchlists (user_id, name) values ($1, 'US') returning id`, [CAROL]);
    await client.query(`insert into watchlist_items (user_id, watchlist_id, security_id) values ($1, $2, $3), ($1, $2, $4), ($1, $2, $5), ($1, $2, $6)`, [CAROL, list.rows[0]!.id, uaa, ubb, ucc, aaa]);

    // UCC has no CIK and AAA is not on a US exchange.
    expect(await sectorFillTargets(db, "sec-edgar", ["NYSE", "NASDAQ"])).toEqual(
      [{ securityId: uaa, symbol: "0000000001" }, { securityId: ubb, symbol: "0000000002" }].sort((a, b) => a.securityId.localeCompare(b.securityId)),
    );
    expect(await sectorFillTargets(db, "sec-edgar", [])).toEqual([]);

    const shared = sharedSectorsRepository(db);
    expect(await shared.set(uaa, "Information Technology", "SEC SIC 3571", "2026-12-19")).toBe(true);
    expect(await shared.set(uaa, "Information Technology", "SEC SIC 3571", "2026-12-20")).toBe(false); // unchanged
    expect(await shared.set(ubb, "Energy", "SEC SIC 1311", "2026-12-19")).toBe(true);
    await expect(shared.set(ubb, "Crypto" as Sector, "x", "2026-12-19")).rejects.toThrow(RangeError);
    expect(await sectorFillTargets(db, "sec-edgar", ["NYSE"])).toEqual([]);

    await sectorsRepository(db, CAROL).set(ubb, "Utilities");
    expect(await sectorsRepository(db, CAROL).forSecurities([uaa, ubb, ucc])).toEqual(
      new Map([
        [uaa, "Information Technology"],
        [ubb, "Utilities"],
      ]),
    );
    // A guess stored from SEC's leftovers code is not a sector; the user's own still shows.
    await shared.set(uaa, "Industrials", "SEC SIC 7389 (Services-Business Services, NEC)", "2026-12-24");
    expect((await sectorsRepository(db, CAROL).forSecurities([uaa])).has(uaa)).toBe(false);
    await sectorsRepository(db, CAROL).fillMissing([{ securityId: uaa, sector: "Financials" }], "test", "system");
    expect((await sectorsRepository(db, CAROL).forSecurities([uaa])).get(uaa)).toBe("Financials");
    await shared.set(uaa, "Information Technology", "SEC SIC 3571", "2026-12-25");
    // Shared rows are readable by any signed-in user but not writable through row-level security.
    const seen = await asUser(client, CAROL, (tx) => tx.query<{ value: string }>("select value from security_classifications order by value"));
    expect(seen.rows.map((r) => r.value)).toEqual(["Energy", "Information Technology"]);
    await expect(asUser(client, CAROL, (tx) => tx.query(`insert into security_classifications (security_id, scheme, value, source, as_of) values ($1, 'gics_sector', 'Energy', 'x', '2026-12-19')`, [ucc]))).rejects.toThrow();
  });
});
