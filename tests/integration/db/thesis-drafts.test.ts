import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { aiRunsRepository } from "@/core/db/repositories/ai-runs";
import { journalRepository } from "@/core/db/repositories/journal";
import { researchRepository } from "@/core/db/repositories/research";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { ThesisDraftError, thesisDraftsRepository, type NewThesisDraft } from "@/core/db/repositories/thesis-drafts";
import { addDays, dateInTimeZone } from "@/core/finance";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";
import { importResearchFile } from "@/core/research/import";
import { createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const PROPOSER = "Claude via the Orion connector";
// The day of the run: a review date has to be in the future.
const TODAY = dateInTimeZone(new Date(), "Australia/Sydney");
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let securityId: string;
let versionId: string;

const draft = (over: Partial<NewThesisDraft> = {}): NewThesisDraft => ({
  securityId,
  statement: "The made-up project gets built on time.",
  wouldChangeMyMind: "The permit is refused.",
  sellConditions: "Sell if the permit is refused.",
  pillars: [
    { title: "Permit granted", killCriteria: "The permit is refused, or not granted by June 2027.", indicators: [{ kind: "manual", label: "Permit still on track" }] },
    { title: "Few short sellers", killCriteria: "Short position above 15%.", indicators: [{ kind: "metric", label: "Short position", metric: "short_interest", comparator: "at_most", threshold: "15" }] },
  ],
  ...over,
});

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const deps = { research: researchRepository(db, ALICE), securities: securityMasterRepository(db), aiRuns: aiRunsRepository(db, ALICE) };
  const { version } = await importResearchFile(deps, ALICE, JSON.stringify(exampleResearchFile()), "egx.json");
  versionId = version.id;
  securityId = (await securityMasterRepository(db).findActive("ASX", ["EGX"])).get("EGX")!.id;
});

describe("thesis drafts", () => {
  it("refuses a thesis for a company without published research", async () => {
    await expect(thesisDraftsRepository(db, ALICE).create(draft(), PROPOSER, TODAY)).rejects.toThrow("no accepted research");
    await researchRepository(db, ALICE).publish(versionId, { reviewDueOn: addDays(TODAY, 180) });
  });

  it("stores one waiting proposal per company, and a newer one replaces it", async () => {
    const repo = thesisDraftsRepository(db, ALICE);
    const first = await repo.create(draft({ statement: "First try." }), PROPOSER, TODAY);
    const second = await repo.create(draft(), PROPOSER, TODAY);
    expect([first.replaced, second.replaced]).toEqual([false, true]);
    const waiting = await repo.pending(securityId);
    expect(waiting.map((d) => d.id)).toEqual([second.draft.id]);
    expect(waiting[0]).toMatchObject({ researchVersionId: versionId, proposer: PROPOSER });
    expect(waiting[0]!.pillars[1]!.indicators[0]).toMatchObject({ metric: "short_interest", key: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect((await client.query("select id from theses")).rows).toHaveLength(0);
    expect((await client.query("select id from audit_log where entity_type = 'thesis_drafts'")).rows).toHaveLength(3);
  });

  it("refuses pillars the thesis form could not show, and unknown metrics", async () => {
    const repo = thesisDraftsRepository(db, ALICE);
    const pillar = draft().pillars[0]!;
    await expect(repo.create(draft({ pillars: [pillar, pillar, pillar, pillar] }), PROPOSER, TODAY)).rejects.toThrow(ThesisDraftError);
    await expect(repo.create(draft({ pillars: [{ ...pillar, indicators: [{ kind: "metric", label: "x", metric: "moon_phase", comparator: "at_least", threshold: "1" }] }] }), PROPOSER, TODAY)).rejects.toThrow("Unknown metric");
    expect(await repo.pending()).toHaveLength(1);
  });

  it("never reads or decides another user's drafts", async () => {
    const [mine] = await thesisDraftsRepository(db, ALICE).pending();
    const bob = thesisDraftsRepository(db, BOB);
    expect(await bob.pending()).toEqual([]);
    expect(await bob.save(mine!.id)).toEqual({ status: "decided" });
    expect(await bob.discard(mine!.id)).toBe(false);
    expect(await bob.savedSince(new Date(0))).toEqual([]);
    expect(await thesisDraftsRepository(db, ALICE).pending()).toHaveLength(1);
  });

  it("saves a proposal as the next thesis version, once", async () => {
    const repo = thesisDraftsRepository(db, ALICE);
    const [waiting] = await repo.pending();
    const saved = await repo.save(waiting!.id);
    expect(saved.status).toBe("saved");
    expect(await repo.save(waiting!.id)).toEqual({ status: "decided" });
    const theses = await journalRepository(db, ALICE).thesisHistory(securityId);
    expect(theses).toHaveLength(1);
    expect(theses[0]).toMatchObject({ versionNumber: 1, statement: "The made-up project gets built on time.", conviction: null, researchVersionId: versionId });
    expect(theses[0]!.pillars).toEqual(waiting!.pillars);
    expect((await repo.savedSince(new Date(0))).map((d) => d.thesisId)).toEqual([theses[0]!.id]);
  });

  it("does not put an old proposal over a thesis written after it", async () => {
    const repo = thesisDraftsRepository(db, ALICE);
    const { draft: old } = await repo.create(draft(), PROPOSER, TODAY, new Date(Date.now() - 60_000));
    await journalRepository(db, ALICE).addThesis({ securityId, statement: "My own words.", wouldChangeMyMind: "Something." });
    expect(await repo.save(old.id)).toEqual({ status: "newer_thesis" });
    expect(await repo.pending()).toHaveLength(1);
    expect(await journalRepository(db, ALICE).thesisHistory(securityId)).toHaveLength(2);
    expect(await repo.discard(old.id)).toBe(true);
    expect(await repo.discard(old.id)).toBe(false);
  });

  it("says when research or a valuation was accepted after the proposal, and lists it to rewrite", async () => {
    const repo = thesisDraftsRepository(db, ALICE);
    const refresh = ORION_TOOLS.find((t) => t.name === "list_research_to_refresh")!;
    const context = { db, userId: ALICE, origin: "https://orion.example", now: new Date() } as Parameters<typeof runTool>[1];
    const { draft: fresh } = await repo.create(draft(), PROPOSER, TODAY);
    expect((await repo.pending())[0]!.overtakenBy).toEqual([]);
    expect(await runTool(refresh, context, {})).toMatchObject({ ok: true, result: { thesesToRewrite: [] } });
    await client.query("update thesis_drafts set created_at = now() - interval '2 days' where id = $1", [fresh.id]);
    expect((await repo.pending(securityId))[0]!.overtakenBy).toEqual(["research"]);
    expect(await runTool(refresh, context, {})).toMatchObject({ ok: true, result: { thesesToRewrite: [{ security: "ASX:EGX", newerAccepted: ["research"] }] } });
    await client.query(
      `insert into valuation_versions (user_id, security_id, version_number, method, as_of, currency, inputs, outputs, base_value_per_share, low_value_per_share, high_value_per_share, data_snapshot)
       values ($1, $2, 1, 'dcf', $3, 'AUD', '{}', '{}', 1.5, 1, 2, '{}')`,
      [ALICE, securityId, TODAY],
    );
    expect((await repo.pending(securityId))[0]!.overtakenBy).toEqual(["research", "valuation"]);
    expect(await repo.discard(fresh.id)).toBe(true);
  });

  it("is proposed and read back through the connector, without becoming a thesis", async () => {
    const call = (name: string, input: unknown) =>
      runTool(ORION_TOOLS.find((t) => t.name === name)!, { db, userId: ALICE, origin: "https://orion.example", now: new Date() } as Parameters<typeof runTool>[1], input);
    const { securityId: _id, ...body } = draft();
    void _id;
    const before = (await client.query("select id from theses")).rows.length;
    expect(await call("save_thesis_draft", { security: "EGX", ...body })).toMatchObject({ ok: true, result: { saved: "draft", security: "ASX:EGX", replacedWaitingDraft: false } });
    expect(await call("get_journal", { security: "EGX" })).toMatchObject({ ok: true, result: { proposedTheses: [{ status: "pending", statement: body.statement }] } });
    expect((await client.query("select id from theses")).rows).toHaveLength(before);
  });
});
