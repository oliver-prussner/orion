import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { aiRunsRepository } from "@/core/db/repositories/ai-runs";
import { bearCaseDebatesRepository, DebatePublishError } from "@/core/db/repositories/bear-case-debates";
import { bearCasesRepository, type BearCaseView } from "@/core/db/repositories/bear-cases";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { exampleBearCaseFile } from "@/core/research/fixtures/example-bear-case";
import { exampleDebateFile } from "@/core/research/fixtures/example-debate";
import { ResearchImportError } from "@/core/research/import";
import { importBearCaseFile } from "@/modules/research/services/import-bear-case";
import { importDebateFile } from "@/modules/research/services/import-debate";
import { asUser, createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let security: { id: string; ticker: string; exchangeCode: string };
let draftBearCase: BearCaseView;
let bearCase: BearCaseView;

const deps = (userId: string) => ({ debates: bearCaseDebatesRepository(db, userId), aiRuns: aiRunsRepository(db, userId) });
const text = (change: (f: ReturnType<typeof exampleDebateFile>) => void = () => {}) => {
  const f = exampleDebateFile();
  f.security.code = "DBT";
  change(f);
  return JSON.stringify(f);
};

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  // Made-up security only.
  const sec = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency) select id, 'DBT', 'Debate Test Ltd (made-up)', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`,
  );
  security = { id: sec.rows[0]!.id, ticker: "DBT", exchangeCode: "ASX" };
  const bear = (summary: string) => {
    const f = exampleBearCaseFile();
    f.security.code = "DBT";
    f.summary = summary;
    return JSON.stringify(f);
  };
  const bearDeps = { bearCases: bearCasesRepository(db, ALICE), securities: securityMasterRepository(db), aiRuns: aiRunsRepository(db, ALICE) };
  const first = await importBearCaseFile(bearDeps, ALICE, bear("First."), security);
  await bearCasesRepository(db, ALICE).publish(first.bearCase.id, new Date("2026-12-18T00:00:00Z"));
  bearCase = (await bearCasesRepository(db, ALICE).get(first.bearCase.id))!;
  const second = await importBearCaseFile(bearDeps, ALICE, bear("Second."), security);
  draftBearCase = (await bearCasesRepository(db, ALICE).get(second.bearCase.id))!;
});

describe("bear case debates", () => {
  it("imports a draft with rounds, outcome counts, claims by round and side, and the AI run", async () => {
    const { debate, warnings } = await importDebateFile(deps(ALICE), text(), bearCase, security);
    expect(debate).toMatchObject({ versionNumber: 1, status: "draft", unansweredCount: 1, partlyAnsweredCount: 1, asOf: "2026-12-18", templateVersion: 1 });
    expect(warnings).toEqual([]);
    const view = await bearCaseDebatesRepository(db, ALICE).get(debate.id);
    expect(view!.rounds.map((r) => [r.argument, r.outcome, r.bullClaims.map((c) => c.ref), r.bearClaims.map((c) => c.ref)])).toEqual([
      [1, "partly_answered", ["C1"], ["C2"]],
      [2, "unanswered", ["C3"], []],
    ]);
    expect(view!.rounds[0]!.bullClaims[0]).toMatchObject({ category: "company_reported", status: "unverified", source: expect.objectContaining({ url: "https://example.com/egx/debt-term-sheet.pdf" }) });
    expect(view!.rounds[1]!.suggestedKillCriterion).toBe("Contract prices below the study's deck for two consecutive quarters.");
    const run = await client.query<{ prompt_id: string; input_refs: Record<string, string[]> }>("select prompt_id, input_refs from ai_runs where id = $1", [debate.aiRunId]);
    expect(run.rows[0]).toMatchObject({ prompt_id: "research.debate", input_refs: { bearCases: [bearCase.bearCase.id] } });
  });

  it("refuses a draft bear case, another bear case version, missing rounds, another company and the same file twice", async () => {
    await expect(importDebateFile(deps(ALICE), text((f) => (f.bearCaseVersion = 2)), draftBearCase, security)).rejects.toThrow(/Publish the bear case/);
    await expect(importDebateFile(deps(ALICE), text((f) => (f.bearCaseVersion = 2)), bearCase, security)).rejects.toMatchObject({ problems: ["This debate answers bear case 2, not bear case 1."] });
    await expect(importDebateFile(deps(ALICE), text((f) => f.rounds.pop()), bearCase, security)).rejects.toMatchObject({ problems: ["No round for bear case argument 2."] });
    await expect(importDebateFile(deps(ALICE), text((f) => (f.security.code = "ABC")), bearCase, security)).rejects.toThrow(ResearchImportError);
    await expect(importDebateFile(deps(ALICE), text(), bearCase, security)).rejects.toThrow(/imported before/);
  });

  it("refuses a debate row on a draft bear case in the database too", async () => {
    await expect(
      client.query(
        `insert into bear_case_debates (user_id, bear_case_id, security_id, version_number, format_version, template_version, as_of, rounds, judge_summary, unanswered_count, partly_answered_count, produced_by, file_sha256)
         values ($1, $2, $3, 1, 1, 1, '2026-12-18', '[]', 'x', 0, 0, 'x', 'abc')`,
        [ALICE, draftBearCase.bearCase.id, security.id],
      ),
    ).rejects.toThrow(/published bear case/);
  });

  it("publishes once, then refuses changes, deletion and edits to its claims", async () => {
    const repo = bearCaseDebatesRepository(db, ALICE);
    const [draft] = await repo.listForBearCase(bearCase.bearCase.id);
    expect((await repo.latestPublishedByBearCase([bearCase.bearCase.id])).size).toBe(0);
    await repo.publish(draft!.id, new Date("2026-12-19T00:00:00Z"));
    await expect(repo.publish(draft!.id)).rejects.toThrow(DebatePublishError);
    expect((await repo.latestPublishedByBearCase([bearCase.bearCase.id])).get(bearCase.bearCase.id)!.id).toBe(draft!.id);
    await expect(client.query("update bear_case_debates set judge_summary = 'x' where id = $1", [draft!.id])).rejects.toThrow(/published/);
    await expect(client.query("delete from bear_case_debates where id = $1", [draft!.id])).rejects.toThrow(/published/);
    expect(await repo.deleteDraft(draft!.id)).toBeNull();
    const [link] = (await client.query<{ claim_id: string }>("select claim_id from bear_case_debate_claim_links where debate_id = $1 limit 1", [draft!.id])).rows;
    await expect(client.query("update claims set text = 'changed' where id = $1", [link!.claim_id])).rejects.toThrow(/published debate/);
    await expect(client.query("delete from bear_case_debate_claim_links where debate_id = $1", [draft!.id])).rejects.toThrow(/published/);
  });

  it("numbers later debates and deletes a draft with its claims", async () => {
    const { debate } = await importDebateFile(deps(ALICE), text((f) => (f.judgeSummary = "Second look.")), bearCase, security);
    expect(debate.versionNumber).toBe(2);
    const claimIds = (await client.query<{ claim_id: string }>("select claim_id from bear_case_debate_claim_links where debate_id = $1", [debate.id])).rows.map((r) => r.claim_id);
    expect(claimIds).toHaveLength(3);
    expect((await bearCaseDebatesRepository(db, ALICE).deleteDraft(debate.id))!.bearCaseId).toBe(bearCase.bearCase.id);
    expect((await client.query("select 1 from claims where id = any($1)", [claimIds])).rows).toHaveLength(0);
  });

  it("keeps users apart in code and in the database", async () => {
    expect(await bearCaseDebatesRepository(db, BOB).listForBearCase(bearCase.bearCase.id)).toEqual([]);
    expect(await bearCaseDebatesRepository(db, BOB).get((await bearCaseDebatesRepository(db, ALICE).listForBearCase(bearCase.bearCase.id))[0]!.id)).toBeNull();
    const seen = await asUser(client, BOB, (tx) => tx.query("select id from bear_case_debates"));
    expect(seen.rows).toHaveLength(0);
  });
});
