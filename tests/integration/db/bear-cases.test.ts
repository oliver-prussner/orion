import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { aiRunsRepository } from "@/core/db/repositories/ai-runs";
import { bearCasesRepository, BearCasePublishError } from "@/core/db/repositories/bear-cases";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { exampleBearCaseFile } from "@/core/research/fixtures/example-bear-case";
import { importBearCaseFile } from "@/core/research/import-bear-case";
import { ResearchImportError } from "@/core/research/import";
import { asUser, createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let security: { id: string; ticker: string; exchangeCode: string };

const deps = (userId: string) => ({ bearCases: bearCasesRepository(db, userId), securities: securityMasterRepository(db), aiRuns: aiRunsRepository(db, userId) });
const text = (change: (f: ReturnType<typeof exampleBearCaseFile>) => void = () => {}) => {
  const f = exampleBearCaseFile();
  change(f);
  return JSON.stringify(f);
};

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  // Made-up security only.
  const sec = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency) select id, 'EGX', 'Example Graphite Ltd (made-up)', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`,
  );
  security = { id: sec.rows[0]!.id, ticker: "EGX", exchangeCode: "ASX" };
});

describe("bear case store", () => {
  it("imports a draft with arguments, claims linked by argument and the AI run", async () => {
    const { bearCase, warnings } = await importBearCaseFile(deps(ALICE), ALICE, text(), security);
    expect(bearCase).toMatchObject({ versionNumber: 1, status: "draft", verdict: "moderate", asOf: "2026-12-17", templateVersion: 2, formatVersion: 2 });
    expect(warnings.length).toBeGreaterThan(0);
    const view = await bearCasesRepository(db, ALICE).get(bearCase.id);
    expect(view!.arguments.map((a) => [a.title, a.severity, a.claims.map((c) => c.ref)])).toEqual([
      ["Funding gap means heavy dilution", "thesis_breaking", ["C1", "C2"]],
      ["Price assumptions look generous", "major", ["C3"]],
    ]);
    expect(view!.arguments[0]!.claims[0]).toMatchObject({ category: "company_reported", status: "unverified", excerpt: "cash and cash equivalents of $12.0 million" });
    expect(view!.arguments[0]!.claims[0]!.source?.url).toBe("https://example.com/egx/annual-report-2026.pdf");
    const run = await client.query<{ prompt_id: string }>("select prompt_id from ai_runs where id = $1", [bearCase.aiRunId]);
    expect(run.rows[0]!.prompt_id).toBe("research.bear-case");
  });

  it("refuses the same file twice and a file about another company", async () => {
    await expect(importBearCaseFile(deps(ALICE), ALICE, text(), security)).rejects.toThrow(/imported before/);
    await expect(importBearCaseFile(deps(ALICE), ALICE, text((f) => (f.security.code = "ABC")), security)).rejects.toThrow(ResearchImportError);
  });

  it("publishes once, then refuses changes, deletion and edits to its claims", async () => {
    const repo = bearCasesRepository(db, ALICE);
    expect(await repo.latestPublished(security.id)).toBeNull();
    const [draft] = await repo.list(security.id);
    const published = await repo.publish(draft!.id, new Date("2026-12-18T00:00:00Z"));
    expect(published.status).toBe("published");
    await expect(repo.publish(draft!.id)).rejects.toThrow(BearCasePublishError);
    expect((await repo.latestPublished(security.id))!.id).toBe(draft!.id);
    expect((await repo.latestPublishedOf([security.id])).get(security.id)!.id).toBe(draft!.id);
    expect((await repo.latestDraftsOf([security.id])).size).toBe(0);
    await expect(client.query("update bear_cases set summary = 'x' where id = $1", [draft!.id])).rejects.toThrow(/published/);
    await expect(client.query("delete from bear_cases where id = $1", [draft!.id])).rejects.toThrow(/published/);
    expect(await repo.deleteDraft(draft!.id)).toBe(false);
    const [link] = (await client.query<{ claim_id: string }>("select claim_id from bear_case_claim_links where bear_case_id = $1 limit 1", [draft!.id])).rows;
    await expect(client.query("update claims set text = 'changed' where id = $1", [link!.claim_id])).rejects.toThrow(/published bear case/);
    await client.query("update claims set status = 'outdated' where id = $1", [link!.claim_id]);
  });

  it("numbers later bear cases and deletes a draft with its claims", async () => {
    const { bearCase } = await importBearCaseFile(deps(ALICE), ALICE, text((f) => (f.summary = "Second look.")), security);
    expect(bearCase.versionNumber).toBe(2);
    const claimIds = (await client.query<{ claim_id: string }>("select claim_id from bear_case_claim_links where bear_case_id = $1", [bearCase.id])).rows.map((r) => r.claim_id);
    expect(await bearCasesRepository(db, ALICE).deleteDraft(bearCase.id)).toBe(true);
    expect((await client.query("select 1 from claims where id = any($1)", [claimIds])).rows).toHaveLength(0);
  });

  it("keeps users apart in code and in the database", async () => {
    expect(await bearCasesRepository(db, BOB).list(security.id)).toEqual([]);
    const seen = await asUser(client, BOB, (tx) => tx.query("select id from bear_cases"));
    expect(seen.rows).toHaveLength(0);
  });
});
