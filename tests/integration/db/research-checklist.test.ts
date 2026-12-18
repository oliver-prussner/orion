import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { normaliseChecklist, researchChecklistRepository } from "@/core/db/repositories/research-checklist";
import { retrospectivesRepository } from "@/core/db/repositories/retrospectives";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up company and lessons only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let lessonId: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney')`);
  const sec = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency) select id, 'CHK', 'Checklist Ltd', 'stock', 'AUD' from exchanges where code = 'TST' returning id`,
  );
  lessonId = (await retrospectivesRepository(db, ALICE).write({ securityId: sec.rows[0]!.id, writtenOn: plainDate("2027-09-01"), lessons: "Missed a customer concentration risk" })).id;
});

describe("research checklist", () => {
  it("tidies items: trims, collapses spaces, drops blanks and repeats", () => {
    expect(normaliseChecklist(["  Check  debt maturities ", "", "Check debt maturities", "Read notes"])).toEqual(["Check debt maturities", "Read notes"]);
    expect(() => normaliseChecklist(["x".repeat(501)])).toThrow(/500 characters/);
  });

  it("saves numbered, audited versions linked to the lesson behind them", async () => {
    const repo = researchChecklistRepository(db, ALICE);
    expect(await repo.current()).toBeNull();
    const v1 = await repo.saveVersion({ items: ["Read the remuneration report"], changeSummary: "Start a checklist" });
    const v2 = await repo.saveVersion({ items: ["Read the remuneration report", "Check customer concentration"], changeSummary: "Customer concentration was missed", retrospectiveId: lessonId });
    expect([v1.versionNumber, v2.versionNumber]).toEqual([1, 2]);
    expect(await repo.current()).toMatchObject({ versionNumber: 2, retrospectiveId: lessonId, items: ["Read the remuneration report", "Check customer concentration"] });
    expect((await repo.history()).map((v) => v.versionNumber)).toEqual([2, 1]);
    const audit = await client.query(`select 1 from audit_log where entity_type = 'research_checklist_versions'`);
    expect(audit.rows).toHaveLength(2);

    await expect(repo.saveVersion({ items: ["Read the remuneration report", "Check customer concentration"], changeSummary: "Same" })).rejects.toThrow(/not changed/);
    await expect(repo.saveVersion({ items: ["Other"], changeSummary: " " })).rejects.toThrow(/what changed/);
  });

  it("never edits a version, and keeps each user's checklist and lessons apart", async () => {
    await expect(client.query("update research_checklist_versions set change_summary = 'x'")).rejects.toThrow(/immutable/);
    await expect(client.query("delete from research_checklist_versions")).rejects.toThrow(/immutable/);
    expect((await asUser(client, BOB, (tx) => tx.query("select id from research_checklist_versions"))).rows).toHaveLength(0);
    await expect(researchChecklistRepository(db, BOB).saveVersion({ items: ["x"], changeSummary: "y", retrospectiveId: lessonId })).rejects.toThrow();
  });
});
