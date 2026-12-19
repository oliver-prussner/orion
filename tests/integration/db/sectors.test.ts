import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { sectorsRepository, type Sector } from "@/core/db/repositories/sectors";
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
});
