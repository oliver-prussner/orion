import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnonymous, asUser, createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";

let client: PGlite;

beforeAll(async () => {
  ({ client } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  await client.query(
    `insert into audit_log (user_id, actor, action, entity_type, entity_id)
     values ($1, 'user', 'create', 'notes', 'a1'), ($2, 'user', 'create', 'notes', 'b1')`,
    [ALICE, BOB],
  );
});

// The row-level security pattern every user-owned table follows (ARCHITECTURE §9):
// a signed-in user sees and changes only rows whose user_id is their own.
describe("row-level security on user-owned tables", () => {
  it("a user reads only their own user row", async () => {
    const rows = await asUser(client, ALICE, (tx) => tx.query<{ email: string }>("select email from users"));
    expect(rows.rows.map((r) => r.email)).toEqual(["alice@example.com"]);
  });

  it("a user cannot update another user's row", async () => {
    const result = await asUser(client, ALICE, (tx) =>
      tx.query("update users set display_name = 'hacked' where id = $1", [BOB]),
    );
    expect(result.affectedRows).toBe(0);
    const bob = await client.query<{ display_name: string | null }>("select display_name from users where id = $1", [BOB]);
    expect(bob.rows[0]?.display_name).toBeNull();
  });

  it("a user can update their own row, and updated_at moves forward", async () => {
    const before = await client.query<{ updated_at: Date }>("select updated_at from users where id = $1", [ALICE]);
    await asUser(client, ALICE, (tx) => tx.query("update users set display_name = 'Alice' where id = $1", [ALICE]));
    const after = await client.query<{ display_name: string; updated_at: Date }>(
      "select display_name, updated_at from users where id = $1",
      [ALICE],
    );
    expect(after.rows[0]?.display_name).toBe("Alice");
    expect(after.rows[0]!.updated_at.getTime()).toBeGreaterThanOrEqual(before.rows[0]!.updated_at.getTime());
  });

  it("a user cannot create user rows (only server code provisions allow-listed users)", async () => {
    await expect(
      asUser(client, ALICE, (tx) => tx.query("insert into users (id, email) values ($1, 'x@example.com')", [ALICE])),
    ).rejects.toThrow(/row-level security/);
  });

  it("a user reads only their own audit entries", async () => {
    const rows = await asUser(client, BOB, (tx) => tx.query<{ entity_id: string }>("select entity_id from audit_log"));
    expect(rows.rows.map((r) => r.entity_id)).toEqual(["b1"]);
  });

  it("a user cannot write audit entries for someone else", async () => {
    await expect(
      asUser(client, ALICE, (tx) =>
        tx.query(`insert into audit_log (user_id, actor, action, entity_type) values ($1, 'user', 'create', 'notes')`, [BOB]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("an anonymous request sees no user data", async () => {
    const users = await asAnonymous(client, (tx) => tx.query("select * from users"));
    const audit = await asAnonymous(client, (tx) => tx.query("select * from audit_log"));
    expect(users.rows).toHaveLength(0);
    expect(audit.rows).toHaveLength(0);
  });

  it("every table in public has row-level security switched on", async () => {
    const result = await client.query<{ relname: string }>(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
         and c.relname <> '__drizzle_migrations'`,
    );
    expect(result.rows).toEqual([]);
  });
});

describe("audit log is append-only", () => {
  it("rejects updates and deletes, even from the database owner", async () => {
    await expect(client.query("update audit_log set context = 'x'")).rejects.toThrow(/append-only/);
    await expect(client.query("delete from audit_log")).rejects.toThrow(/append-only/);
    await expect(client.query("truncate audit_log")).rejects.toThrow(/append-only/);
  });

  it("keeps entries when someone tries to delete the user", async () => {
    await expect(client.query("delete from users where id = $1", [BOB])).rejects.toThrow(/foreign key/);
  });
});
