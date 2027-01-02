import { describe, expect, it } from "vitest";
import { compressOldProviderResponses, providerResponsesRepository } from "@/core/db/repositories/provider-responses";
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

  it("does not store an identical body twice in a row, but keeps a changed one and a change back", async () => {
    const { client, db } = await createTestDatabase();
    const repo = providerResponsesRepository(db);
    const base = { provider: "test", requestKey: "k", request: "GET /k", contentType: "application/json", licence: "personal" as const };
    const at = (d: string) => new Date(`2026-12-${d}T07:00:00Z`);
    await repo.save({ ...base, body: "A", retrievedAt: at("10") });
    const again = await repo.save({ ...base, body: "A", retrievedAt: at("11") });
    expect(again.retrievedAt.toISOString()).toBe(at("11").toISOString());
    await repo.save({ ...base, body: "B", retrievedAt: at("12") });
    await repo.save({ ...base, body: "A", retrievedAt: at("13") });
    await repo.save({ ...base, body: "A", contentType: "text/plain", retrievedAt: at("14") });
    // A different request with the same body is its own row.
    await repo.save({ ...base, requestKey: "other", body: "A", retrievedAt: at("14") });

    const rows = await client.query<{ request_key: string; body: string; content_type: string; first: Date; last: Date }>(
      `select request_key, body, content_type, coalesce(first_retrieved_at, retrieved_at) as first, retrieved_at as last from provider_responses order by request_key, retrieved_at`,
    );
    expect(rows.rows.map((r) => [r.request_key, r.body, r.content_type, r.first.toISOString().slice(8, 10), r.last.toISOString().slice(8, 10)])).toEqual([
      ["k", "A", "application/json", "10", "11"],
      ["k", "B", "application/json", "12", "12"],
      ["k", "A", "application/json", "13", "13"],
      ["k", "A", "text/plain", "14", "14"],
      ["other", "A", "application/json", "14", "14"],
    ]);
    expect((await repo.findLatest("test", "k", at("11")))?.contentType).toBe("text/plain");
  });

  it("compresses old bodies without losing a byte, and reads them back", async () => {
    const { client, db } = await createTestDatabase();
    const repo = providerResponsesRepository(db);
    const base = { provider: "test", request: "GET /k", contentType: "application/json", licence: "personal" as const };
    const big = JSON.stringify({ rows: Array.from({ length: 200 }, (_, i) => ({ day: i, close: "1.2345", note: "héllo ✓" })) });
    await repo.save({ ...base, requestKey: "old", body: big, retrievedAt: new Date("2025-06-01T00:00:00Z") });
    await repo.save({ ...base, requestKey: "new", body: "recent", retrievedAt: new Date("2026-12-01T00:00:00Z") });

    expect(await compressOldProviderResponses(db, new Date("2025-12-19T00:00:00Z"), 10)).toBe(1);
    expect(await compressOldProviderResponses(db, new Date("2025-12-19T00:00:00Z"), 10)).toBe(0);
    const rows = await client.query<{ request_key: string; body: string | null; size: number | null }>(
      `select request_key, body, octet_length(body_gzip) as size from provider_responses order by request_key`,
    );
    expect(rows.rows[1]).toMatchObject({ request_key: "old", body: null });
    expect(rows.rows[1]!.size!).toBeLessThan(big.length / 5);
    expect(rows.rows[0]).toMatchObject({ request_key: "new", body: "recent", size: null });

    // Short bodies and the newest filing list stay as text; an older copy of the list does not.
    await repo.save({ ...base, requestKey: "short", body: "x", retrievedAt: new Date("2025-06-01T00:00:00Z") });
    await repo.save({ ...base, requestKey: "submissions/1", body: big, retrievedAt: new Date("2025-06-01T00:00:00Z") });
    await repo.save({ ...base, requestKey: "submissions/1", body: `${big} `, retrievedAt: new Date("2025-07-01T00:00:00Z") });
    expect(await compressOldProviderResponses(db, new Date("2025-12-19T00:00:00Z"), 10)).toBe(1);
    const lists = await client.query<{ text: boolean }>(`select body is not null as text from provider_responses where request_key like 'submissions/%' order by retrieved_at`);
    expect(lists.rows.map((r) => r.text)).toEqual([false, true]);

    const back = await repo.findLatest("test", "old", new Date(0));
    expect(back?.body).toBe(big);
    // The same body received again is recognised and stored as text again.
    await repo.save({ ...base, requestKey: "old", body: big, retrievedAt: new Date("2026-12-19T00:00:00Z") });
    const after = await client.query<{ n: number; gz: number }>(`select count(*)::int as n, count(body_gzip)::int as gz from provider_responses where request_key = 'old'`);
    expect(after.rows[0]).toEqual({ n: 1, gz: 0 });
  });
});
