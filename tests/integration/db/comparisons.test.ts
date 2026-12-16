import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { ComparisonSetInputError, comparisonsRepository } from "@/core/db/repositories/comparisons";
import { asUser, createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const sec: string[] = [];

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const ex = await client.query<{ id: string }>("select id from exchanges where code = 'ASX'");
  // Made-up securities; real holdings never go in the repository.
  for (const t of ["AAA", "BBB", "CCC"]) {
    const r = await client.query<{ id: string }>(
      `insert into securities (exchange_id, ticker, name, type, currency) values ($1, $2, $3, 'stock', 'AUD') returning id`,
      [ex.rows[0]!.id, t, `${t} Test Ltd`],
    );
    sec.push(r.rows[0]!.id);
  }
});

describe("comparisons repository", () => {
  it("creates a set with members in order and audits every row", async () => {
    const repo = comparisonsRepository(db, ALICE);
    const set = await repo.createSet({ name: "Miners", purpose: "Which balance sheet is stronger?", securityIds: [sec[1]!, sec[0]!] });
    const view = await repo.getSet(set.id);
    expect(view!.members.map((m) => m.security.ticker)).toEqual(["BBB", "AAA"]);
    expect(view!.members[0]!.exchangeCode).toBe("ASX");
    expect(await repo.listSets()).toEqual([expect.objectContaining({ name: "Miners", memberCount: 2 })]);
    const audit = await client.query<{ entity_type: string }>("select entity_type from audit_log where user_id = $1 and entity_type like 'comparison%'", [ALICE]);
    expect(audit.rows.map((r) => r.entity_type).sort()).toEqual(["comparison_set_members", "comparison_set_members", "comparison_sets"]);
  });

  it("replaces members and their order", async () => {
    const repo = comparisonsRepository(db, ALICE);
    const set = await repo.createSet({ name: "Reorder", securityIds: [sec[0]!, sec[1]!] });
    expect(await repo.replaceMembers(set.id, [sec[2]!, sec[1]!, sec[0]!])).toBe(true);
    expect((await repo.getSet(set.id))!.members.map((m) => m.security.ticker)).toEqual(["CCC", "BBB", "AAA"]);
  });

  it("refuses too few, duplicated or unknown companies, and leaves nothing behind", async () => {
    const repo = comparisonsRepository(db, ALICE);
    await expect(repo.createSet({ name: "One", securityIds: [sec[0]!] })).rejects.toThrow(ComparisonSetInputError);
    await expect(repo.createSet({ name: "Dup", securityIds: [sec[0]!, sec[0]!] })).rejects.toThrow(/more than once/);
    await expect(repo.createSet({ name: "Ghost", securityIds: [sec[0]!, "00000000-0000-4000-8000-0000000000ff"] })).rejects.toThrow(/security master/);
    expect((await repo.listSets()).map((s) => s.name)).not.toContain("Ghost");
    await expect(repo.createSet({ name: " ", securityIds: [sec[0]!, sec[1]!] })).rejects.toThrow();
  });

  it("deletes a set with its members", async () => {
    const repo = comparisonsRepository(db, ALICE);
    const set = await repo.createSet({ name: "Temp", securityIds: [sec[0]!, sec[1]!] });
    expect(await repo.deleteSet(set.id)).toBe(true);
    expect(await repo.getSet(set.id)).toBeNull();
    const left = await client.query("select 1 from comparison_set_members where comparison_set_id = $1", [set.id]);
    expect(left.rows).toHaveLength(0);
  });

  it("row-level security and the same-user trigger keep sets private", async () => {
    const set = await comparisonsRepository(db, ALICE).createSet({ name: "Private", securityIds: [sec[0]!, sec[1]!] });
    const seen = await asUser(client, BOB, (tx) => tx.query("select id from comparison_sets where id = $1", [set.id]));
    expect(seen.rows).toHaveLength(0);
    await expect(
      client.query("insert into comparison_set_members (user_id, comparison_set_id, security_id, position) values ($1, $2, $3, 5)", [BOB, set.id, sec[2]!]),
    ).rejects.toThrow(/does not belong/);
  });
});
