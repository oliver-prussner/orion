import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { weightedClassificationsRepository } from "@/core/db/repositories/weighted-classifications";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up securities only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let miner: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney')`);
  const secs = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency) select id, 'MIN', 'Made-up Miner Ltd', 'stock', 'AUD' from exchanges where code = 'TST' returning id`,
  );
  miner = secs.rows[0]!.id;
});

describe("weightedClassificationsRepository (issue #240)", () => {
  it("creates a classification, sets targets and a holding's split, audited and private", async () => {
    const repo = weightedClassificationsRepository(db, ALICE);
    const treeId = await repo.create(" Commodity ", ["Gold", "Copper", "Gold", "Lithium"]);
    await expect(repo.create("Commodity", ["Silver"])).rejects.toThrow(/already have/);
    let [tree] = await repo.list();
    expect(tree!.name).toBe("Commodity");
    expect(tree!.categories.map((c) => c.name)).toEqual(["Gold", "Copper", "Lithium"]);
    const [gold, copper, lithium] = tree!.categories.map((c) => c.id) as [string, string, string];

    await repo.setTargets(treeId, new Map([[gold, "0.3"], [copper, "0.3"], [lithium, ""]]));
    await expect(repo.setTargets(treeId, new Map([[lithium, "0.5"]]))).rejects.toThrow(/more than 100%/);
    await repo.setSplit(treeId, miner, new Map([[gold, "0.6"], [copper, "0.4"], [lithium, ""]]));
    await expect(repo.setSplit(treeId, miner, new Map([[gold, "0.7"], [copper, "0.4"]]))).rejects.toThrow(/more than 100%/);

    [tree] = await repo.list();
    expect(tree!.categories.map((c) => c.target?.toString() ?? null)).toEqual(["0.3", "0.3", null]);
    expect(tree!.splits.get(miner)!.map((p) => [p.category, p.weight.toString()])).toEqual([
      ["Gold", "0.6"],
      ["Copper", "0.4"],
    ]);

    const audit = await client.query<{ entity_type: string }>("select entity_type from audit_log where user_id = $1 and entity_type like 'classification%' order by created_at", [ALICE]);
    expect(audit.rows.map((r) => r.entity_type)).toEqual(["classification_trees", "classification_categories", "classification_categories", "classification_weights"]);

    expect(await weightedClassificationsRepository(db, BOB).list()).toEqual([]);
    await expect(weightedClassificationsRepository(db, BOB).setSplit(treeId, miner, new Map())).rejects.toThrow(/No such classification/);
    expect((await asUser(client, BOB, (tx) => tx.query("select * from classification_weights"))).rows).toHaveLength(0);

    await repo.remove(treeId);
    expect(await repo.list()).toEqual([]);
    expect((await client.query("select * from classification_weights")).rows).toHaveLength(0);
  });
});
