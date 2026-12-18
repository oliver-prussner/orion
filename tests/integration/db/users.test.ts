import { describe, expect, it } from "vitest";
import { provisionUser, usersRepository } from "@/core/db/repositories/users";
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

describe("usersRepository.updatePreferences", () => {
  it("saves only changed fields and audits them with before and after", async () => {
    const { client, db } = await createTestDatabase();
    await client.query("insert into auth.users (id, email) values ($1, 'owner@example.com')", [ID]);
    await provisionUser(db, { id: ID, email: "owner@example.com" });
    const repo = usersRepository(db, ID);

    const first = await repo.updatePreferences({ displayName: "Owner", reportingCurrency: "AUD", timeZone: "Australia/Perth" });
    expect(first.changed).toEqual(["displayName", "timeZone"]);
    expect(first.user).toMatchObject({ displayName: "Owner", reportingCurrency: "AUD", timeZone: "Australia/Perth" });

    const again = await repo.updatePreferences({ displayName: "Owner", reportingCurrency: "AUD", timeZone: "Australia/Perth" });
    expect(again.changed).toEqual([]);

    const audit = await client.query<{ action: string; before: unknown; after: unknown; context: string }>(
      "select action, before, after, context from audit_log where user_id = $1 and action = 'update'",
      [ID],
    );
    expect(audit.rows).toEqual([
      {
        action: "update",
        before: { displayName: null, timeZone: "Australia/Sydney" },
        after: { displayName: "Owner", timeZone: "Australia/Perth" },
        context: "settings: preferences",
      },
    ]);
  });

  it("refuses a currency the database check rejects", async () => {
    const { client, db } = await createTestDatabase();
    await client.query("insert into auth.users (id, email) values ($1, 'owner@example.com')", [ID]);
    await provisionUser(db, { id: ID, email: "owner@example.com" });
    await expect(usersRepository(db, ID).updatePreferences({ displayName: null, reportingCurrency: "aud", timeZone: "UTC" })).rejects.toThrow();
  });

  it("saves the dashboard layout with an audit entry, and null restores the default", async () => {
    const { client, db } = await createTestDatabase();
    await client.query("insert into auth.users (id, email) values ($1, 'owner@example.com')", [ID]);
    await provisionUser(db, { id: ID, email: "owner@example.com" });
    const repo = usersRepository(db, ID);
    expect((await repo.get())!.dashboardLayout).toBeNull();
    const layout = [
      { id: "research", visible: true },
      { id: "portfolio", visible: false },
    ];
    await repo.saveDashboardLayout(layout);
    expect((await repo.get())!.dashboardLayout).toEqual(layout);
    await repo.saveDashboardLayout(null);
    expect((await repo.get())!.dashboardLayout).toBeNull();
    const audit = await client.query<{ before: unknown; after: unknown; context: string }>(
      "select before, after, context from audit_log where user_id = $1 and context = 'dashboard: layout' order by occurred_at, id",
      [ID],
    );
    expect(audit.rows.map((r) => r.after)).toEqual([{ dashboardLayout: layout }, { dashboardLayout: null }]);
  });
});
