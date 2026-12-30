import { beforeAll, describe, expect, it } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { eventsRepository } from "@/core/db/repositories/events";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { pricesRepository } from "@/core/db/repositories/prices";
import { researchRepository } from "@/core/db/repositories/research";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { statementDraftsRepository } from "@/core/db/repositories/statement-drafts";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { addDays, dateInTimeZone, toDecimal } from "@/core/finance";
import { exampleBearCaseFile } from "@/core/research/fixtures/example-bear-case";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";
import { loadNewCompanies } from "@/core/research/new-companies-load";
import { exampleStatementsFile } from "@/core/statements/fixtures/example-statements";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { acceptCase } from "@/modules/research/services/accept-case";
import { createTestDatabase, createUser } from "./test-database";

// Made-up company and figures.
const ALICE = "00000000-0000-4000-8000-0000000c1e01";
const BOB = "00000000-0000-4000-8000-0000000c1e02";
/** Days counted from the run: drafts are stamped with the real time, so fixed dates would stop making sense once passed. */
const day = (n: number) => addDays(dateInTimeZone(new Date(), "Australia/Sydney"), n);
const NOW = new Date(`${day(10)}T01:00:00Z`);
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let securityId: string;

const save = async (name: string, input: unknown) => {
  const outcome = await runTool(ORION_TOOLS.find((t) => t.name === name)!, { db, userId: ALICE, origin: "https://orion.example", now: NOW }, input);
  if (!outcome.ok) throw new Error(JSON.stringify(outcome));
};
const only = async () => (await loadNewCompanies(db, ALICE, NOW))[0]!;

beforeAll(async () => {
  const t = await createTestDatabase();
  db = t.db;
  await createUser(t.client, ALICE, "alice-case@example.com");
  await createUser(t.client, BOB, "bob-case@example.com");
  securityId = (await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker: "EGX", name: "Example Graphite", type: "stock", currency: "AUD" }, ALICE, "test")).id;
  await ideasRepository(db, ALICE).addStep(securityId, { stage: "spotted", reason: "Made-up idea.", source: "Made-up list", occurredOn: day(2) });
  await pricesRepository(db).upsert(securityId, [{ date: day(8), open: null, high: null, low: null, close: toDecimal("7.5"), adjustedClose: null, volume: null, currency: "AUD" as const }], { provider: "test", licence: "personal", retrievedAt: NOW });
  await save("save_research_draft", { file: JSON.stringify(exampleResearchFile()) });
  await save("save_statements", { file: JSON.stringify({ ...exampleStatementsFile(), company: { exchange: "ASX", code: "EGX", name: "Example Graphite" } }) });
  await save("save_valuation_draft", { security: "ASX:EGX", inputs: { ...exampleValuationInputs, currency: "AUD" }, notes: "Made-up." });
  await save("save_bear_case", { file: JSON.stringify(exampleBearCaseFile()) });
  await save("save_score_draft", { security: "ASX:EGX", kind: "quality", templateId: "quality-standard", judgements: [{ key: "pricing_power", score: 7.5, reason: "Made-up." }] });
  await save("save_score_draft", { security: "ASX:EGX", kind: "opportunity", templateId: "opportunity", judgements: [{ key: "portfolio_fit", score: 7.5, reason: "Made-up." }] });
});

describe("acceptCase", () => {
  it("sends the case back to Claude when results come out before it is accepted (D-113)", async () => {
    const events = eventsRepository(db, ALICE);
    await events.addManual({ securityIds: [securityId], kind: "announcement", category: "results", occurredOn: day(12), title: "Made-up results", materiality: "material", sourceDescription: "Made-up announcement" });
    expect((await only()).next.step).toBe("review_drafts");
    const [after] = await loadNewCompanies(db, ALICE, new Date(`${day(13)}T01:00:00Z`));
    expect(after!.next).toMatchObject({ step: "valuation", who: "claude", what: expect.stringContaining(`${day(12)}: Made-up results`) });
  });

  it("does nothing for someone else, whatever ids they send", async () => {
    const { draftIds } = await only();
    expect(await acceptCase(db, BOB, securityId, draftIds, NOW)).toEqual({ saved: 0, problem: null });
    expect((await only()).next.step).toBe("review_drafts");
  });

  it("makes every shown draft the user's own, with the newest price and a review date, and leaves the decision to them", async () => {
    const before = await only();
    expect(Object.values(before.draftIds).every((id) => id !== null)).toBe(true);
    expect(await acceptCase(db, ALICE, securityId, before.draftIds, NOW)).toEqual({ saved: 6, problem: null });
    // The accounts copied from its report are in first, so the quality score could use them.
    expect(before.draftIds.statements).toHaveLength(1);
    expect(await statementDraftsRepository(db, ALICE).pending()).toEqual([]);
    expect((await financialStatementsRepository(db).listForSecurity(securityId)).length).toBeGreaterThan(0);

    const research = (await researchRepository(db, ALICE).statusBySecurity([securityId], day(10))).get(securityId)!;
    expect(research).toMatchObject({ status: "published", versionId: before.draftIds.research });
    expect("reviewDueOn" in research && research.reviewDueOn! > day(10)).toBe(true);
    const [version] = await valuationsRepository(db, ALICE).listVersions(securityId);
    expect(version).toMatchObject({ versionNumber: 1, notes: "Made-up.", inputs: { price: "7.5", priceDate: day(8) }, dataSnapshot: { enteredBy: "accepted as proposed" } });
    expect(await valuationDraftsRepository(db, ALICE).pending(securityId)).toEqual([]);
    expect((await bearCasesRepository(db, ALICE).latestPublished(securityId))?.id).toBe(before.draftIds.bearCase);
    const runs = (await scoreRunsRepository(db, ALICE).latestBySecurity([securityId])).get(securityId)!;
    expect(runs.quality).toBeTruthy();
    // The verdict was worked out with the valuation and bear case in place.
    expect(runs.opportunity?.verdict?.reasons.join(" ")).not.toMatch(/case against/i);
    expect((await only()).next).toMatchObject({ step: "decide", who: "ollie" });
  });

  it("saves nothing twice when the button is pressed again", async () => {
    const again = await acceptCase(db, ALICE, securityId, { statements: [], research: null, valuation: null, bearCase: null, qualityScore: null, opportunityScore: null }, NOW);
    expect(again).toEqual({ saved: 0, problem: null });
    expect(await valuationsRepository(db, ALICE).listVersions(securityId)).toHaveLength(1);
  });

  it("publishes an update to accepted research with what changed (D-125), and never an older draft than the newest", async () => {
    await save("save_research_draft", { file: JSON.stringify({ ...exampleResearchFile(), summary: "A second made-up version." }) });
    await save("save_research_draft", { file: JSON.stringify({ ...exampleResearchFile(), summary: "Made-up. This version corrects a date." }) });
    const versions = (await researchRepository(db, ALICE).listReports()).find((r) => r.security.id === securityId)!.versions;
    const [newest, older] = versions.filter((v) => v.status === "draft").sort((a, b) => b.versionNumber - a.versionNumber);
    const ids = (research: string) => ({ statements: [], research, valuation: null, bearCase: null, qualityScore: null, opportunityScore: null });
    expect(await acceptCase(db, ALICE, securityId, ids(older!.id), NOW)).toEqual({ saved: 0, problem: null });
    expect((await researchRepository(db, ALICE).getVersion(older!.id))?.version.status).toBe("draft");
    expect(await acceptCase(db, ALICE, securityId, ids(newest!.id), NOW)).toEqual({ saved: 1, problem: null });
    expect((await researchRepository(db, ALICE).getVersion(newest!.id))?.version).toMatchObject({
      status: "published",
      changeSummary: `Version ${newest!.versionNumber}: This version corrects a date.\n\nVersion ${older!.versionNumber}: Its summary now says: A second made-up version.`,
    });
  });
});
