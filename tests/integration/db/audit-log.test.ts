import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { auditLogRepository } from "@/core/db/repositories/audit-log";
import { createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  // Five entries for Alice a minute apart (two about watchlists), one for Bob.
  for (const [i, type] of ["watchlists", "transactions", "watchlists", "transactions", "accounts"].entries()) {
    await client.query(
      `insert into audit_log (user_id, actor, action, entity_type, entity_id, after, occurred_at)
       values ($1, 'user', 'create', $2, $3, '{"n": 1}', timestamptz '2026-12-01T00:00:00Z' + make_interval(mins => $4))`,
      [ALICE, type, `e${i}`, i],
    );
  }
  await client.query(`insert into audit_log (user_id, actor, action, entity_type) values ($1, 'user', 'create', 'secret_bob_type')`, [BOB]);
});

describe("audit log repository", () => {
  it("pages newest first with totals", async () => {
    const repo = auditLogRepository(db, ALICE);
    const one = await repo.page({ page: 1, pageSize: 2 });
    expect(one).toMatchObject({ total: 5, page: 1, pageCount: 3 });
    expect(one.entries.map((e) => e.entityId)).toEqual(["e4", "e3"]);
    const three = await repo.page({ page: 3, pageSize: 2 });
    expect(three.entries.map((e) => e.entityId)).toEqual(["e0"]);
  });

  it("clamps a page past the end to the last page", async () => {
    const result = await auditLogRepository(db, ALICE).page({ page: 99, pageSize: 2 });
    expect(result.page).toBe(3);
    expect(result.entries.map((e) => e.entityId)).toEqual(["e0"]);
  });

  it("filters by record type and lists the types present", async () => {
    const repo = auditLogRepository(db, ALICE);
    const result = await repo.page({ entityType: "watchlists", page: 1, pageSize: 50 });
    expect(result.entries.map((e) => e.entityId)).toEqual(["e2", "e0"]);
    expect(await repo.entityTypes()).toEqual(["accounts", "transactions", "watchlists"]);
  });

  it("never shows another user's entries", async () => {
    const bob = auditLogRepository(db, BOB);
    expect((await bob.page({ page: 1, pageSize: 50 })).total).toBe(1);
    expect(await bob.entityTypes()).toEqual(["secret_bob_type"]);
    expect((await bob.page({ entityType: "watchlists", page: 1, pageSize: 50 })).total).toBe(0);
  });
});
