import { describe, expect, it, vi } from "vitest";

vi.mock("@/core/db/server", () => ({
  databaseConfigured: (env: Record<string, string | undefined>) => Boolean(env.DATABASE_URL),
  getDb: () => ({ tag: "db" }),
}));

import { requireUserDb } from "./require-user-db";

const e2e = { ORION_E2E_AUTH_BYPASS: "1", ORION_E2E_USER_ID: "00000000-0000-4000-8000-0000000000e2" };

describe("requireUserDb", () => {
  it("refuses without a database, before looking at the user", async () => {
    const result = await requireUserDb({ ...e2e });
    expect(result).toMatchObject({ ok: false, reason: "no_database" });
  });

  it("refuses when nobody is signed in", async () => {
    const result = await requireUserDb({ DATABASE_URL: "postgres://x", ORION_E2E_AUTH_BYPASS: "1" });
    expect(result).toMatchObject({ ok: false, reason: "signed_out", message: "Please sign in again." });
  });

  it("gives the database and the user together", async () => {
    const result = await requireUserDb({ DATABASE_URL: "postgres://x", ...e2e });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.user.id).toBe(e2e.ORION_E2E_USER_ID);
      expect(result.db).toEqual({ tag: "db" });
    }
  });
});
