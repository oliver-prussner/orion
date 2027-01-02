import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { researchPipelineRepository } from "@/core/db/repositories/research-pipeline";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { toDecimal } from "@/core/finance";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies.
const ALICE = "00000000-0000-4000-8000-0000000f4c01";
const BOB = "00000000-0000-4000-8000-0000000f4c02";
const NOW = new Date("2027-01-10T01:00:00Z");
const SESSION = "session_01Example0000000000";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const call = (name: string, input: unknown, now = NOW, userId = ALICE) => runTool(ORION_TOOLS.find((t) => t.name === name)!, { db, userId, origin: "https://orion.example", now }, input);
const save = (lead: object, now = NOW, userId = ALICE) => call("save_leads", { leads: [lead] }, now, userId);

const found = { security: "ASX:PIP", stage: "discovery", outcome: "advance", source: "contract", whatHappened: "Made up: won a large contract.", eventOn: "2027-01-08", reason: "Large next to its sales." };
const scores = { upside: 4, early: 5, likelihood: 4, catalyst: 4, quality: 3, downside: 3, evidence: 3 };

beforeAll(async () => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 503 }));
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice-pipe@example.com");
  await createUser(client, BOB, "bob-pipe@example.com");
  const master = securityMasterRepository(db);
  for (const [ticker, name] of [["PIP", "Pipe Example Ltd"], ["UNR", "Unread Example Ltd"]]) await master.ensure({ exchangeCode: "ASX", ticker: ticker!, name: name!, type: "stock", currency: "AUD" }, ALICE, "test");
}, 60_000);
afterAll(() => vi.unstubAllGlobals());

describe("research pipeline (D-182)", () => {
  it("takes a company from found to the shortlist, and never through the same stage twice", async () => {
    expect(await save(found)).toMatchObject({ ok: true, result: { saved: [{ security: "ASX:PIP", priority: null }], refused: [] } });
    expect(await save(found)).toMatchObject({ result: { saved: [], refused: [{ why: expect.stringContaining("already waits") }] } });
    expect(await call("get_research_pipeline", { view: "daily" })).toMatchObject({ result: { toScreen: [{ security: "ASX:PIP", name: "Pipe Example Ltd" }], market: { next: "ASX", target: 0.6 }, asxUnread: { count: 1, today: [{ security: "ASX:UNR" }] } } });

    expect(await save({ ...found, stage: "screen" })).toMatchObject({ ok: false });
    expect(await save({ ...found, stage: "screen", scores })).toMatchObject({ result: { saved: [{ priority: 79 }], startDeepNow: [] } });

    const assessed = { ...found, stage: "assessment", outcome: undefined, scores };
    expect(await save(assessed)).toMatchObject({ ok: false });
    await call("save_first_looks", { looks: [{ security: "ASX:PIP", lookedOn: "2027-01-10", price: "1", priceDate: "2027-01-08", bear: "0.7", base: "1.6", bull: "2.4", verdict: "full_case", reason: "Made up: cheap against its cash flow." }] });
    expect(await save(assessed)).toMatchObject({ result: { saved: [{ outcome: "advance" }], startDeepNow: ["ASX:PIP"] } });
    expect(await call("get_research_pipeline", { view: "deep" })).toMatchObject({ result: { waiting: [{ security: "ASX:PIP", base: "1.6", baseAbovePrice: "60%" }], shortlist: [] } });

    expect(await save({ ...assessed, stage: "deep", outcome: "advance" })).toMatchObject({ ok: false });
    expect(await save({ ...assessed, stage: "deep", outcome: "advance", risk: "Made up: the contract is cancelled." })).toMatchObject({ ok: true });
    expect(await call("get_research_pipeline", { view: "deep" })).toMatchObject({ result: { waiting: [], shortlist: [{ security: "ASX:PIP", risk: "Made up: the contract is cancelled." }] } });
    expect(await call("get_research_pipeline", { view: "daily", securities: ["ASX:PIP", "ASX:UNR"] })).toMatchObject({ result: { known: [{ stage: "deep", outcome: "advance" }], neverSeen: ["ASX:UNR"] } });
  });

  it("gives a bear case writer names only", async () => {
    const answer = await call("get_research_pipeline", { view: "bear_case" });
    expect(answer).toMatchObject({ ok: true });
    expect(Object.keys((answer as { result: object }).result)).toEqual(["needCaseAgainst"]);
  });

  it("refuses an unknown listing, a future event and a clash in what is given", async () => {
    expect(await save({ ...found, security: "ASX:NONE" })).toMatchObject({ ok: false });
    expect(await save({ ...found, security: "ASX:UNR", eventOn: "2027-02-01" })).toMatchObject({ ok: false });
    expect(await save({ ...found, security: "ASX:UNR", outcome: undefined })).toMatchObject({ ok: false });
    expect(await call("save_research_run", {})).toMatchObject({ ok: false });
  });

  it("records a run, has a later one fill in its cost once, and reviews both", async () => {
    expect(await call("save_research_run", { run: { kind: "daily", startedAt: "2027-01-10T00:30:00Z", sessionId: SESSION, summary: "Made up.", repeats: 2, stageTokens: { discovery: 1000, screen: 3000 }, lesson: "Read the cash line first." } })).toMatchObject({ ok: true, result: { saved: true } });
    expect(await call("get_research_pipeline", { view: "daily" })).toMatchObject({ result: { costsToFillIn: [SESSION], recentLessons: ["Read the cash line first."] } });
    expect(await call("save_research_run", { usage: [{ sessionId: SESSION, tokens: 900_000, costUsd: "8" }] })).toMatchObject({ result: { saved: false, costFilledInFor: [SESSION] } });
    expect(await call("save_research_run", { usage: [{ sessionId: SESSION, tokens: 1, costUsd: "1" }] })).toMatchObject({ result: { costFilledInFor: [] } });
    expect(await call("get_research_pipeline", { view: "review" })).toMatchObject({
      result: { cost: { total: "US$8.00", perQualified: "US$8.00", byStage: { discovery: "US$2.00", screen: "US$6.00" } }, repeatsMet: 2, sources: [{ source: "contract", found: 1, screened: 1, assessed: 1, qualified: 1 }], market: { asx: 1, asxShare: 1 } },
    });
  });

  it("keeps each user's pipeline to themselves", async () => {
    const bob = researchPipelineRepository(db, BOB);
    expect(await bob.leads()).toEqual([]);
    expect(await bob.runs()).toEqual([]);
    expect(await bob.fillUsage([{ sessionId: SESSION, tokens: 5, costUsd: toDecimal("5") }], "test")).toEqual([]);
    expect((await researchPipelineRepository(db, ALICE).runs())[0]?.costUsd?.toString()).toBe("8");
    expect(await save({ ...found, security: "ASX:UNR" }, NOW, BOB)).toMatchObject({ ok: true });
    expect((await researchPipelineRepository(db, ALICE).leads()).some((l) => l.ticker === "UNR")).toBe(false);
  });

  it("puts a company the user owns without research first, for that user only", async () => {
    const owned = (await securityMasterRepository(db).findActive("ASX", ["UNR"])).get("UNR")!;
    const portfolio = portfolioRepository(db, BOB);
    const account = await portfolio.createAccount({ name: "Made up", baseCurrency: "AUD" });
    await portfolio.addTransaction({ accountId: account.id, type: "buy", tradeDate: "2026-12-01", securityId: owned.id, quantity: "10", price: "2", amount: "20", fees: "0", currency: "AUD" });
    expect(await call("get_research_pipeline", { view: "deep" }, NOW, BOB)).toMatchObject({ result: { waiting: [{ security: "ASX:UNR", owned: true, source: "ollie" }] } });
    expect(await call("get_research_pipeline", { view: "daily" }, NOW, BOB)).toMatchObject({ result: { toDeep: [{ security: "ASX:UNR", owned: true, now: false }] } });
    expect(JSON.stringify(await call("get_research_pipeline", { view: "deep" }))).not.toContain('"owned"');
    // The writer of its report is told too, so the conclusion is for an owner; someone who does not own it is not.
    const ask = { exchange: "ASX", code: "UNR", name: "Made-up Unread" };
    expect(await call("get_research_instructions", ask, NOW, BOB)).toMatchObject({ result: { owned: expect.stringContaining("for an owner") } });
    expect(await call("get_research_instructions", ask)).not.toHaveProperty("result.owned");
  });
});
