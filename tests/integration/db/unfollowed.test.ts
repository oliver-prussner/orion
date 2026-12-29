import { beforeAll, describe, expect, it, vi } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { loadWeeklyBriefing } from "@/core/briefing/load";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { pricesRepository } from "@/core/db/repositories/prices";
import { researchRepository } from "@/core/db/repositories/research";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { plainDate, toDecimal } from "@/core/finance";
import { exampleBearCaseFile } from "@/core/research/fixtures/example-bear-case";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";
import { loadWaiting } from "@/core/research/waiting";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { acceptCase } from "@/modules/research/services/accept-case";
import { loadProposedScores, loadProposedScoresOf } from "@/core/research/proposed-scores";
import { loadUnfollowed, newestFirst } from "@/core/research/unfollowed";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies and figures.
const ALICE = "00000000-0000-4000-8000-0000000c3e01";
const BOB = "00000000-0000-4000-8000-0000000c3e02";
const NOW = new Date("2027-01-10T01:00:00Z");
const TODAY = plainDate("2027-01-10");
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let client: Awaited<ReturnType<typeof createTestDatabase>>["client"];
let found: string;
let watched: string;

const save = async (name: string, input: unknown) => {
  const outcome = await runTool(ORION_TOOLS.find((t) => t.name === name)!, { db, userId: ALICE, origin: "https://orion.example", now: NOW }, input);
  if (!outcome.ok) throw new Error(JSON.stringify(outcome));
};
const list = async (userId = ALICE) => (await loadUnfollowed(db, userId, TODAY, researchRepository(db, userId).listReports())).companies;
/** Every opportunity judgement answered, so the score has a total. */
const JUDGED = ["surprise_record", "revisions", "catalyst_strength", "independent_confirmation", "portfolio_fit"].map((key) => ({ key, score: 7.5, reason: "Made-up." }));

beforeAll(async () => {
  const t = await createTestDatabase();
  db = t.db;
  client = t.client;
  await createUser(t.client, ALICE, "alice-found@example.com");
  await createUser(t.client, BOB, "bob-found@example.com");
  const ensure = async (ticker: string) => (await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker, name: `Example ${ticker}`, type: "stock", currency: "AUD" }, ALICE, "test")).id;
  found = await ensure("EGF");
  watched = await ensure("EGW");
  await sectorsRepository(db, ALICE).set(found, "Materials");
  const lists = watchlistsRepository(db, ALICE);
  const watchlist = await lists.createWatchlist({ name: "Mine" });
  await lists.addItem({ watchlistId: watchlist.id, securityId: watched });
  for (const [id, code] of [[found, "EGF"], [watched, "EGW"]] as const) {
    await pricesRepository(db).upsert(id, [{ date: plainDate("2027-01-08"), open: null, high: null, low: null, close: toDecimal("7.5"), adjustedClose: null, volume: null, currency: "AUD" as const }], { provider: "test", licence: "personal", retrievedAt: NOW });
    await save("save_research_draft", { file: JSON.stringify({ ...exampleResearchFile(), security: { exchange: "ASX", code, name: `Example ${code}` } }) });
  }
});

describe("loadUnfollowed", () => {
  it("lists what Claude researched and the user neither owns nor watches", async () => {
    expect(await list()).toEqual([{ id: found, name: "Example EGF", code: "EGF", sector: "Materials", score: null, hasReport: true, researchedAt: expect.any(Date) }]);
    expect(await list(BOB)).toEqual([]);
  });

  it("puts the newest research first, and the better score first when saved together (D-144)", async () => {
    const [row] = await list();
    const at = (id: string, day: string) => ({ ...row!, id, researchedAt: new Date(`${day}T00:00:00Z`) });
    expect(newestFirst([at("best", "2027-01-01"), at("next", "2027-01-05"), at("old", "2026-12-01"), at("last", "2027-01-05")]).map((c) => c.id)).toEqual(["next", "last", "best", "old"]);
    // A newer draft of any kind counts as new research.
    const [report] = await researchRepository(db, ALICE).listReports();
    expect(row!.researchedAt.getTime()).toBeGreaterThanOrEqual(report!.versions[0]!.createdAt.getTime());
  });

  it("shows the score accepting the drafts gives, and saves nothing to work it out", async () => {
    await save("save_valuation_draft", { security: "ASX:EGF", inputs: { ...exampleValuationInputs, currency: "AUD" } });
    await save("save_bear_case", { file: JSON.stringify({ ...exampleBearCaseFile(), security: { exchange: "ASX", code: "EGF", name: "Example EGF" } }) });
    await save("save_score_draft", { security: "ASX:EGF", kind: "quality", templateId: "quality-standard", judgements: [{ key: "pricing_power", score: 7.5, reason: "Made-up." }] });
    await save("save_score_draft", { security: "ASX:EGF", kind: "opportunity", templateId: "opportunity", judgements: JUDGED });
    const [row] = await list();
    const proposed = await loadProposedScores(db, ALICE, found, TODAY);
    expect(row!.score).toEqual({ total: proposed.opportunity!.total, draft: true });
    expect((await scoreRunsRepository(db, ALICE).latestBySecurity([found])).size).toBe(0);
    // The weekly briefing names it too, apart from the picks, and only for this user.
    const briefing = await loadWeeklyBriefing(db, ALICE, TODAY);
    const draftScore = proposed.opportunity!.total!.toFixed(0);
    expect(briefing.picks!.items).toEqual([]);
    expect(briefing.newFinds).toEqual([{ securityId: found, name: "Example EGF", code: "EGF", sector: "Materials", draftScore, pickNeeds: 65, reachesCutoff: proposed.opportunity!.total!.gte(65) }]);
    expect(briefing.headlines).toContain(`Best new find: Example EGF, draft score ${draftScore} out of 100, ${proposed.opportunity!.total!.gte(65) ? "waiting for you (a pick needs 65 or more)" : "below the 65 a pick needs"}.`);
    expect((await loadWeeklyBriefing(db, BOB, TODAY)).newFinds).toEqual([]);
    // Claude is told the same draft scores, apart from the saved ones, and only for this user.
    const scores = (userId: string) => runTool(ORION_TOOLS.find((t) => t.name === "get_scores")!, { db, userId, origin: "https://orion.example", now: NOW }, {});
    expect(await scores(ALICE)).toMatchObject({ ok: true, result: { companies: [{ security: "ASX:EGF", quality: null, opportunity: null, ifDraftsAccepted: { opportunity: { total: proposed.opportunity!.total!.toString() } } }] } });
    expect(await scores(BOB)).toMatchObject({ ok: true, result: { companies: [] } });
    expect(await loadProposedScores(db, BOB, found, TODAY)).toEqual({ quality: null, opportunity: null, runs: { quality: null, opportunity: null } });

    const w = await loadWaiting(db, ALICE, NOW);
    const work = w.work.find((x) => x.securityId === found)!;
    const score = (kind: string) => w.scores.find((s) => s.securityId === found && s.kind === kind)!.id;
    await acceptCase(db, ALICE, found, { statements: [], research: work.report!.versionId, valuation: work.valuation!.id, bearCase: work.bearCase!.id, qualityScore: score("quality"), opportunityScore: score("opportunity") }, NOW);
    const run = (await scoreRunsRepository(db, ALICE).latestBySecurity([found])).get(found)!;
    expect(run.opportunity!.rawTotal.toFixed(4)).toBe(proposed.opportunity!.rawTotal.toFixed(4));
    expect(run.opportunity!.grade).toBe(proposed.opportunity!.grade);
    // What the Scores tab showed for the draft is what is then saved, down to the verdict.
    expect(run.opportunity).toMatchObject({ pillars: proposed.runs.opportunity!.pillars, verdict: proposed.runs.opportunity!.verdict });
    expect(run.quality!.rawTotal.toFixed(4)).toBe(proposed.quality!.rawTotal.toFixed(4));
    expect((await list())[0]!.score).toEqual({ total: run.opportunity!.total, draft: false });
  });

  it("scores several companies as it scores each alone, in no more reads", async () => {
    // Each company has something different waiting, so a mix-up between them would show.
    const cases = [
      { code: "EGM", close: "7.5", score: 7.5, price: "7", research: true },
      { code: "EGN", close: "3.2", score: 5, price: "3", research: false },
      { code: "EGO", close: null, score: 2.5, price: null, research: true },
    ];
    const ids: string[] = [];
    for (const c of cases) {
      const security = { exchange: "ASX", code: c.code, name: `Example ${c.code}` } as const;
      const { id } = await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker: c.code, name: security.name, type: "stock", currency: "AUD" }, ALICE, "test");
      ids.push(id);
      if (c.close) await pricesRepository(db).upsert(id, [{ date: plainDate("2027-01-08"), open: null, high: null, low: null, close: toDecimal(c.close), adjustedClose: null, volume: toDecimal(50000), currency: "AUD" as const }], { provider: "test", licence: "personal", retrievedAt: NOW });
      if (c.research) await save("save_research_draft", { file: JSON.stringify({ ...exampleResearchFile(), security }) });
      if (c.price) await save("save_valuation_draft", { security: `ASX:${c.code}`, inputs: { ...exampleValuationInputs, currency: "AUD", price: c.price } });
      if (c.code === "EGN") await save("save_bear_case", { file: JSON.stringify({ ...exampleBearCaseFile(), security }) });
      await save("save_score_draft", { security: `ASX:${c.code}`, kind: "opportunity", templateId: "opportunity", judgements: JUDGED.map((j) => ({ ...j, score: c.score })) });
    }
    const alone = new Map<string, unknown>();
    for (const id of ids) alone.set(id, await loadProposedScores(db, ALICE, id, TODAY));
    const together = await loadProposedScoresOf(db, ALICE, ids, TODAY);
    expect(together).toEqual(alone);
    expect(new Set([...together.values()].map((p) => p.opportunity!.rawTotal.toFixed(4))).size).toBe(3);

    const query = vi.spyOn(client, "query");
    await loadProposedScoresOf(db, ALICE, ids.slice(0, 1), TODAY);
    const one = query.mock.calls.length;
    query.mockClear();
    await loadProposedScoresOf(db, ALICE, ids, TODAY);
    expect(one).toBeGreaterThan(0);
    expect(query.mock.calls.length).toBeLessThanOrEqual(one);
    query.mockRestore();
  });

  it("leaves out a company the user turned down", async () => {
    await ideasRepository(db, ALICE).addStep(found, { stage: "spotted", reason: "Made-up idea.", source: "Made-up list", occurredOn: TODAY });
    await ideasRepository(db, ALICE).addStep(found, { stage: "dropped", reason: "Not for me.", source: "ollie", occurredOn: TODAY });
    expect((await list()).map((c) => c.code)).not.toContain("EGF");
  });
});
