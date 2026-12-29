import { describe, expect, it } from "vitest";
import { sectorsRepository, sharedSectorsRepository } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { createTestDatabase, createUser } from "./test-database";

// Made-up listings only.
const USER = "00000000-0000-4000-8000-00000000000a";

describe("security master successors and ISINs (#257)", () => {
  it("links a security to its successor, delists it, follows the chain and refuses loops", async () => {
    const { client, db } = await createTestDatabase();
    await createUser(client, USER, "alice@example.com");
    await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney') on conflict (code) do nothing`);
    const repo = securityMasterRepository(db);
    const old = await repo.ensure({ exchangeCode: "TST", ticker: "OLD", name: "Old Ltd", type: "stock", currency: "AUD" }, USER, "test");
    const mid = await repo.ensure({ exchangeCode: "TST", ticker: "MID", name: "Mid Ltd", type: "stock", currency: "AUD" }, USER, "test");
    const now = await repo.ensure({ exchangeCode: "TST", ticker: "NOW", name: "Now Ltd", type: "stock", currency: "AUD" }, USER, "test");

    await repo.recordSuccessor(old.id, mid.id, "2026-03-01", USER, "renamed");
    await repo.recordSuccessor(mid.id, now.id, "2026-09-01", USER, "takeover");
    await repo.recordSuccessor(mid.id, now.id, "2026-09-01", USER, "takeover"); // no change
    expect(await repo.currentListing(old.id)).toBe(now.id);
    expect(await repo.currentListing(now.id)).toBe(now.id);

    const rows = await client.query<{ ticker: string; status: string; delisted_on: string | null }>(`select ticker, status, delisted_on::text from securities where id in ($1, $2) order by ticker`, [mid.id, old.id]);
    expect(rows.rows).toEqual([
      { ticker: "MID", status: "delisted", delisted_on: "2026-09-01" },
      { ticker: "OLD", status: "delisted", delisted_on: "2026-03-01" },
    ]);
    const audit = await client.query(`select 1 from audit_log where entity_type = 'securities' and action = 'update'`);
    expect(audit.rows).toHaveLength(2);

    await expect(repo.recordSuccessor(now.id, old.id, "2026-10-01", USER, "x")).rejects.toThrow(/loop/);
    await expect(repo.recordSuccessor(now.id, now.id, "2026-10-01", USER, "x")).rejects.toThrow(RangeError);
  });

  it("allows one active listing per ISIN on an exchange", async () => {
    const { client } = await createTestDatabase();
    await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney') on conflict (code) do nothing`);
    const add = (ticker: string, status = "active") =>
      client.query(
        `insert into securities (exchange_id, ticker, name, type, currency, isin, status, delisted_on)
         select id, $1, $1, 'stock', 'AUD', 'AU000000TST1', $2::security_status, case when $2 = 'delisted' then date '2026-01-01' end from exchanges where code = 'TST'`,
        [ticker, status],
      );
    await add("AAA");
    await expect(add("BBB")).rejects.toThrow();
    await add("CCC", "delisted");
  });

  it("adds an exchange-wide list once, keeps existing names, and stores shared sectors in bulk", async () => {
    const { client, db } = await createTestDatabase();
    await createUser(client, USER, "alice@example.com");
    const repo = securityMasterRepository(db);
    const mine = await repo.ensure({ exchangeCode: "ASX", ticker: "AAA", name: "Alpha (my name)", type: "stock", currency: "AUD" }, USER, "test");
    const list = [
      { ticker: "AAA", name: "ALPHA LIMITED" },
      { ticker: "BBB", name: "BETA LIMITED" },
      { ticker: "CCC", name: "GAMMA LIMITED" },
    ];
    const first = await repo.addListings("ASX", "AUD", list);
    expect(first.added).toBe(2);
    expect(first.ids.get("AAA")).toBe(mine.id);
    expect((await repo.addListings("ASX", "AUD", list)).added).toBe(0);
    const names = await client.query<{ ticker: string; name: string }>(`select ticker, name from securities order by ticker`);
    expect(names.rows.map((r) => r.name)).toEqual(["Alpha (my name)", "Beta Limited", "Gamma Limited"]);

    const shared = sharedSectorsRepository(db);
    const items = [...first.ids].map(([ticker, securityId]) => ({ securityId, sector: ticker === "CCC" ? ("Energy" as const) : ("Materials" as const), source: "ASX GICS industry group" }));
    expect(await shared.setMany(items, "2026-12-19")).toBe(3);
    expect(await shared.setMany(items, "2026-12-20")).toBe(0);
    expect(await shared.setMany([{ ...items[2]!, sector: "Utilities" }], "2026-12-21")).toBe(1);
    expect(await sectorsRepository(db, USER).forSecurities([...first.ids.values()])).toEqual(
      new Map([
        [first.ids.get("AAA")!, "Materials"],
        [first.ids.get("BBB")!, "Materials"],
        [first.ids.get("CCC")!, "Utilities"],
      ]),
    );
  });

  it("stores and tidies names that came in capitals only, changing nothing else", async () => {
    const { client, db } = await createTestDatabase();
    const repo = securityMasterRepository(db);
    const { ids } = await repo.addListings("ASX", "AUD", [{ ticker: "MUN", name: "MADE UP NICKEL LIMITED" }, { ticker: "MUX", name: "Made-up eXample Ltd" }]);
    const nameOf = async (t: string) => (await client.query<{ name: string }>("select name from securities where id = $1", [ids.get(t)])).rows[0]!.name;
    expect(await nameOf("MUN")).toBe("Made Up Nickel Limited");
    // As stored before names were tidied.
    await client.query("update securities set name = 'MADE UP NICKEL LIMITED' where id = $1", [ids.get("MUN")]);
    expect(await repo.tidyNames()).toBe(1);
    expect(await nameOf("MUN")).toBe("Made Up Nickel Limited");
    expect(await nameOf("MUX")).toBe("Made-up eXample Ltd");
    expect(await repo.tidyNames()).toBe(0);
  });
});
