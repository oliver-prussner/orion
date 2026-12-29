import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { setAsideDraftsRepository } from "@/core/db/repositories/set-aside-drafts";
import { createTestDatabase, createUser } from "./test-database";

// Made-up company only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const ONE = "00000000-0000-4000-8000-000000000001";
const TWO = "00000000-0000-4000-8000-000000000002";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let company: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const { rows } = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'ASD', 'Made-up', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`);
  company = rows[0]!.id;
}, 60_000);

describe("setAsideDraftsRepository", () => {
  it("sets drafts aside once, brings them back, and logs both", async () => {
    const repo = setAsideDraftsRepository(db, ALICE);
    await repo.setAside(company, [ONE, TWO, ONE]);
    await repo.setAside(company, [ONE]);
    expect(await repo.all()).toEqual(new Map([[ONE, company], [TWO, company]]));
    await repo.bringBack(company, [ONE]);
    expect(await repo.all()).toEqual(new Map([[TWO, company]]));
    const log = await client.query<{ action: string }>(`select action from audit_log where entity_type = 'set_aside_drafts' order by created_at`);
    expect(log.rows.map((r) => r.action)).toEqual(["create", "delete"]);
  });

  it("never reads or brings back another user's drafts", async () => {
    const bob = setAsideDraftsRepository(db, BOB);
    expect(await bob.all()).toEqual(new Map());
    await bob.bringBack(company, [TWO]);
    expect(await setAsideDraftsRepository(db, ALICE).all()).toEqual(new Map([[TWO, company]]));
  });

  it("says it can't remember yet, rather than failing, on a database without the table", async () => {
    await client.query("drop table set_aside_drafts");
    expect(await setAsideDraftsRepository(db, ALICE).all()).toBeNull();
  });
});
