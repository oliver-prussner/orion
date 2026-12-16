import { describe, expect, it } from "vitest";
import { provisionUser } from "@/core/db/repositories/users";
import { createTestDatabase } from "./test-database";

const ID = "00000000-0000-4000-8000-00000000000a";

describe("provisionUser", () => {
  it("creates the user once, with an audit entry, on first sign-in", async () => {
    const { client, db } = await createTestDatabase();
    await client.query("insert into auth.users (id, email) values ($1, 'owner@example.com')", [ID]);

    expect(await provisionUser(db, { id: ID, email: "owner@example.com" })).toEqual({ created: true });
    expect(await provisionUser(db, { id: ID, email: "owner@example.com" })).toEqual({ created: false });

    const users = await client.query<{ email: string; reporting_currency: string }>("select email, reporting_currency from users");
    expect(users.rows).toEqual([{ email: "owner@example.com", reporting_currency: "AUD" }]);
    const audit = await client.query<{ action: string; entity_type: string; actor: string }>(
      "select action, entity_type, actor from audit_log where user_id = $1",
      [ID],
    );
    expect(audit.rows).toEqual([{ action: "create", entity_type: "users", actor: "system" }]);
  });

  it("refuses a user with no Supabase Auth account", async () => {
    const { db } = await createTestDatabase();
    await expect(provisionUser(db, { id: ID, email: "ghost@example.com" })).rejects.toThrow();
  });
});
