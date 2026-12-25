import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { statementDraftsRepository } from "@/core/db/repositories/statement-drafts";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up company only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

const draft = { exchange: "ASX", code: "ZZX", companyName: "Example Ltd", periods: ["FY2026"], body: "{}", source: "Orion connector" };

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
});

describe("statementDraftsRepository", () => {
  it("creates pending drafts, then imports or discards each once, auditing every step", async () => {
    const repo = statementDraftsRepository(db, ALICE);
    const a = await repo.create(draft);
    const b = await repo.create({ ...draft, code: "ZZY" });
    expect((await repo.pending()).map((d) => d.code).sort()).toEqual(["ZZX", "ZZY"]);

    expect(await repo.markImported(a.id, new Date("2026-12-19T02:00:00Z"))).toBe(true);
    expect(await repo.markImported(a.id)).toBe(false);
    expect(await repo.discard(b.id)).toBe(true);
    expect(await repo.pending()).toEqual([]);
    expect((await repo.get(a.id))?.status).toBe("imported");

    // The page says what was imported lately; discarded and older ones are left out.
    expect((await repo.importedSince(new Date("2026-12-19T00:00:00Z"))).map((d) => d.id)).toEqual([a.id]);
    expect(await repo.importedSince(new Date("2026-12-20T00:00:00Z"))).toEqual([]);

    const audit = await client.query<{ action: string; after: { status?: string; source?: string } }>(
      "select action, after from audit_log where entity_type = 'statement_drafts' and entity_id = $1 order by created_at",
      [a.id],
    );
    expect(audit.rows.map((r) => [r.action, r.after.source ?? r.after.status])).toEqual([
      ["create", "Orion connector"],
      ["update", "imported"],
    ]);
  });

  it("keeps drafts private to their owner", async () => {
    const mine = await statementDraftsRepository(db, ALICE).create(draft);
    expect(await statementDraftsRepository(db, BOB).get(mine.id)).toBeNull();
    expect(await statementDraftsRepository(db, BOB).discard(mine.id)).toBe(false);
    const seen = await asUser(client, BOB, (tx) => tx.query("select id from statement_drafts"));
    expect(seen.rows).toEqual([]);
  });

  it("refuses an oversized file and a decided draft without a date", async () => {
    await expect(statementDraftsRepository(db, ALICE).create({ ...draft, body: "x".repeat(524_289) })).rejects.toThrow();
    await expect(
      client.query("insert into statement_drafts (user_id, exchange, code, company_name, periods, body, source, status) values ($1, 'ASX', 'ZZX', 'E', '[]', '{}', 's', 'imported')", [ALICE]),
    ).rejects.toThrow();
  });
});
