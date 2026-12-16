import { describe, expect, it } from "vitest";
import { providerResponsesRepository } from "@/core/db/repositories/provider-responses";
import { asUser, createTestDatabase, createUser } from "./test-database";

describe("provider responses repository", () => {
  it("saves raw bodies with a hash and finds the latest fresh one", async () => {
    const { client, db } = await createTestDatabase();
    const repo = providerResponsesRepository(db);
    const base = { provider: "test", requestKey: "prices:TST", request: "GET /eod/TST", contentType: "application/json", licence: "personal" as const };
    await repo.save({ ...base, body: "old", retrievedAt: new Date("2026-12-15T07:00:00Z") });
    const saved = await repo.save({ ...base, body: "new", retrievedAt: new Date("2026-12-16T07:00:00Z") });
    expect(saved.bodySha256).toMatch(/^[0-9a-f]{64}$/);

    expect((await repo.findLatest("test", "prices:TST", new Date("2026-12-14T00:00:00Z")))?.body).toBe("new");
    expect(await repo.findLatest("test", "prices:TST", new Date("2026-12-17T00:00:00Z"))).toBeNull();
    expect(await repo.findLatest("other", "prices:TST", new Date(0))).toBeNull();

    // Server-only table: signed-in users see nothing.
    const userId = "00000000-0000-4000-8000-00000000000a";
    await createUser(client, userId, "alice@example.com");
    const rows = await asUser(client, userId, (tx) => tx.query("select * from provider_responses"));
    expect(rows.rows).toHaveLength(0);
  });
});
