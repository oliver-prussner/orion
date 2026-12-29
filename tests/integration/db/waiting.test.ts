import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { sharedEventsRepository } from "@/core/db/repositories/events";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { researchVersions } from "@/core/db/schema";
import { pricesRepository } from "@/core/db/repositories/prices";
import { setAsideDraftsRepository } from "@/core/db/repositories/set-aside-drafts";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { addDays, dateInTimeZone, plainDate, toDecimal } from "@/core/finance";
import { exampleBearCaseFile } from "@/core/research/fixtures/example-bear-case";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";
import { byCompany, loadWaiting, waitingNames, waitingParts } from "@/core/research/waiting";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { acceptCase } from "@/modules/research/services/accept-case";
import { exampleStatementsFile } from "@/core/statements/fixtures/example-statements";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies and figures.
const ALICE = "00000000-0000-4000-8000-0000000c2e01";
const BOB = "00000000-0000-4000-8000-0000000c2e02";
const NOW = new Date("2027-01-10T01:00:00Z");
const TODAY = dateInTimeZone(NOW, "Australia/Sydney");
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let known: string;
let fresh: string;

const save = async (name: string, input: unknown) => {
  const outcome = await runTool(ORION_TOOLS.find((t) => t.name === name)!, { db, userId: ALICE, origin: "https://orion.example", now: NOW }, input);
  if (!outcome.ok) throw new Error(JSON.stringify(outcome));
};
const research = (code: string, summary?: string) => {
  const file = exampleResearchFile();
  return save("save_research_draft", { file: JSON.stringify({ ...file, ...(summary && { summary }), security: { exchange: "ASX", code, name: `Example ${code}` } }) });
};
const bearCase = (code: string, summary?: string) => {
  const file = exampleBearCaseFile();
  return save("save_bear_case", { file: JSON.stringify({ ...file, ...(summary && { summary }), security: { exchange: "ASX", code, name: `Example ${code}` } }) });
};
const NOTHING = { statements: [], research: null, valuation: null, bearCase: null, qualityScore: null, opportunityScore: null };
const waiting = (userId = ALICE) => loadWaiting(db, userId, NOW);

beforeAll(async () => {
  const t = await createTestDatabase();
  db = t.db;
  await createUser(t.client, ALICE, "alice-wait@example.com");
  await createUser(t.client, BOB, "bob-wait@example.com");
  const ensure = async (ticker: string) => (await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker, name: `Example ${ticker}`, type: "stock", currency: "AUD" }, ALICE, "test")).id;
  known = await ensure("EGX");
  fresh = await ensure("EGN");
});

describe("loadWaiting", () => {
  it("has nothing at first", async () => {
    expect(waitingParts(await waiting())).toEqual([]);
  });

  it("gathers a company's report, valuation and bear case, for their owner only", async () => {
    await research("EGX");
    await save("save_valuation_draft", { security: "ASX:EGX", inputs: { ...exampleValuationInputs, currency: "AUD" } });
    await bearCase("EGX");
    await save("save_score_draft", { security: "ASX:EGX", kind: "quality", templateId: "quality-standard", judgements: [{ key: "pricing_power", score: 7.5, reason: "Made-up." }] });
    const w = await waiting();
    expect(waitingParts(w)).toEqual(["1 report", "1 valuation", "1 case against", "1 score"]);
    expect(w.work).toMatchObject([{ securityId: known, report: { first: true } }]);
    expect((await waitingNames(db, w)).get(known)).toEqual({ code: "ASX:EGX", name: "Example EGX" });
    expect(waitingParts(await waiting(BOB))).toEqual([]);
    // One card holds all of it, accounts too once they pass the checks; what waits alone stays in its own list (D-131).
    await save("save_statements", { file: JSON.stringify({ ...exampleStatementsFile(), company: { exchange: "ASX", code: "EGX", name: "Example EGX" } }) });
    await save("save_score_draft", { security: "ASX:EGN", kind: "quality", templateId: "quality-standard", judgements: [{ key: "pricing_power", score: 7.5, reason: "Made-up." }] });
    const all = await waiting();
    const codes = new Map([[known, "ASX:EGX"], [fresh, "ASX:EGN"]]);
    const accounts = all.statements.map((s) => s.id);
    const grouped = byCompany(all, codes, new Set(accounts));
    expect(grouped.companies).toMatchObject([{ securityId: known, report: { first: true }, quality: { kind: "quality" }, opportunity: null, statements: [{ id: accounts[0] }] }]);
    expect(grouped.scores.map((s) => s.securityId)).toEqual([fresh]);
    expect(grouped.statements).toEqual([]);
    expect(byCompany(all, codes, new Set()).statements.map((s) => s.id)).toEqual(accounts);
    expect(await bearCasesRepository(db, BOB).drafts()).toEqual(new Map());
  });

  it("asks for a new company's drafts once, as one case", async () => {
    await ideasRepository(db, ALICE).addStep(fresh, { stage: "spotted", reason: "Made-up idea.", source: "Made-up list", occurredOn: plainDate("2027-01-02") });
    await pricesRepository(db).upsert(fresh, [{ date: plainDate("2027-01-08"), open: null, high: null, low: null, close: toDecimal("7.5"), adjustedClose: null, volume: null, currency: "AUD" as const }], { provider: "test", licence: "personal", retrievedAt: NOW });
    await research("EGN");
    await save("save_valuation_draft", { security: "ASX:EGN", inputs: { ...exampleValuationInputs, currency: "AUD" } });
    // Half written, it is Claude's to finish, so it does not ask yet.
    const half = await waiting();
    expect(half.cases).toEqual([]);
    expect(half.work.map((c) => c.securityId)).toEqual([known]);
    await bearCase("EGN");
    for (const [kind, templateId, key] of [["quality", "quality-standard", "pricing_power"], ["opportunity", "opportunity", "portfolio_fit"]]) {
      await save("save_score_draft", { security: "ASX:EGN", kind, templateId, judgements: [{ key, score: 7.5, reason: "Made-up." }] });
    }
    const w = await waiting();
    expect(w.cases.map((c) => c.securityId)).toEqual([fresh]);
    expect(w.work.map((c) => c.securityId)).toEqual([known]);
    expect(w.scores.map((s) => s.securityId)).toEqual([known]);
  });

  it("accepts one company's work with one press, a newer report with what changed (D-125)", async () => {
    const [first] = (await waiting()).work;
    const ids = { ...NOTHING, research: first!.report!.versionId, valuation: first!.valuation!.id, bearCase: first!.bearCase!.id };
    expect(await acceptCase(db, BOB, known, ids, NOW)).toEqual({ saved: 0, problem: null });
    expect(await acceptCase(db, ALICE, known, ids, NOW)).toEqual({ saved: 3, problem: null });
    expect((await waiting()).work).toEqual([]);

    await research("EGX", "A newer made-up summary.");
    await bearCase("EGX", "A newer made-up case against.");
    const [newer] = (await waiting()).work;
    expect(newer).toMatchObject({ report: { first: false, summary: "A newer made-up summary." }, valuation: null, bearCase: { summary: "A newer made-up case against." } });
    await research("EGX", "Made-up words. This version corrects a made-up price.");
    const [newest] = (await waiting()).work;
    const changes = "Version 3: This version corrects a made-up price.\n\nVersion 2: Its summary now says: A newer made-up summary.";
    expect(newest!.report).toMatchObject({ first: false, changes });
    // A page left open still shows version 2, which version 3 has replaced: that one is not saved.
    expect(await acceptCase(db, ALICE, known, { ...NOTHING, research: newer!.report!.versionId, bearCase: newer!.bearCase!.id }, NOW)).toEqual({ saved: 1, problem: null });
    expect(await acceptCase(db, ALICE, known, { ...NOTHING, research: newest!.report!.versionId }, NOW)).toEqual({ saved: 1, problem: null });
    expect((await waiting()).work).toEqual([]);
    const versions = await db.select({ n: researchVersions.versionNumber, status: researchVersions.status, changes: researchVersions.changeSummary }).from(researchVersions).where(eq(researchVersions.id, newest!.report!.versionId));
    expect(versions).toEqual([{ n: 3, status: "published", changes }]);
  });

  it("hands a new report's writer the versions already held, and asks for what changed", async () => {
    const run = (userId: string, name: string, input: unknown) => runTool(ORION_TOOLS.find((t) => t.name === name)!, { db, userId, origin: "https://orion.example", now: NOW }, input);
    const ask = { exchange: "ASX", code: "EGX", name: "Example EGX" };
    expect(await run(ALICE, "get_research_instructions", ask)).toMatchObject({
      ok: true,
      result: { earlierVersions: { whatToDo: expect.stringContaining("keep what still holds"), versions: [{ versionNumber: 3, status: "published" }, { versionNumber: 2, status: "draft", summary: "A newer made-up summary." }, { versionNumber: 1, status: "published" }] } },
    });
    expect(await run(BOB, "get_research_instructions", ask)).not.toHaveProperty("result.earlierVersions");
    // Late, withdrawn or newly audited accounts of the past year are handed over too (D-128).
    expect(await run(ALICE, "get_research_instructions", ask)).not.toHaveProperty("result.accountsWarnings");
    const event = (externalId: string, title: string, occurredOn: string) => ({ externalId, kind: "announcement" as const, category: "governance" as const, occurredOn: plainDate(occurredOn), publishedAt: null, title, materiality: "notable" as const, url: null, details: {}, securityIds: [known] });
    await sharedEventsRepository(db).record("financial-filings", [event("made-up-1", "Change of Auditor", addDays(TODAY, -100)), event("made-up-2", "Change of Auditor", addDays(TODAY, -400)), event("made-up-3", "Quarterly report", addDays(TODAY, -50))]);
    expect(await run(ALICE, "get_research_instructions", ask)).toMatchObject({ result: { accountsWarnings: { notices: [{ what: "auditor change", title: "Change of Auditor", on: addDays(TODAY, -100) }] } } });
    const draft = (summary: string) => run(ALICE, "save_research_draft", { file: JSON.stringify({ ...exampleResearchFile(), summary, security: ask }) });
    expect(await draft("Made-up, with no word on changes.")).toMatchObject({ result: { warnings: expect.arrayContaining([expect.stringContaining("does not say what changed from version 3")]) } });
    const said = await draft("Made-up. This version adds a made-up customer.");
    expect(JSON.stringify(said)).not.toContain("does not say what changed");
  });
});

describe("dismissed drafts (D-143)", () => {
  it("are not asked about until something newer arrives, and nothing is deleted", async () => {
    const id = (await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker: "EGD", name: "Example EGD", type: "stock", currency: "AUD" }, ALICE, "test")).id;
    await research("EGD");
    await save("save_valuation_draft", { security: "ASX:EGD", inputs: { ...exampleValuationInputs, currency: "AUD" } });
    await bearCase("EGD");
    const own = async () => (await waiting()).work.find((w) => w.securityId === id);
    const w = (await own())!;
    const ids = [w.report!.versionId, w.valuation!.id, w.bearCase!.id];
    const repo = setAsideDraftsRepository(db, ALICE);
    await repo.setAside(id, ids);
    expect(await own()).toBeUndefined();
    expect((await waiting()).dismissed.map((d) => [d.securityId, new Set(d.draftIds)])).toEqual([[id, new Set(ids)]]);
    await research("EGD", "A made-up newer report.");
    expect(await own()).toMatchObject({ report: { summary: "A made-up newer report." }, valuation: null, bearCase: null });
    await repo.bringBack(id, ids);
    expect(await own()).toMatchObject({ valuation: { id: w.valuation!.id }, bearCase: { id: w.bearCase!.id } });
    expect((await waiting()).dismissed).toEqual([]);
  });
});
