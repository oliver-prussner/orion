import { beforeAll, describe, expect, it } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { pricesRepository } from "@/core/db/repositories/prices";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import { plainDate, toDecimal } from "@/core/finance";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";
import { IDEA_CHOICES } from "@/core/research/ideas";
import { prescreenSignal } from "@/core/research/signals";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies and figures.
const ALICE = "00000000-0000-4000-8000-0000000c0e01";
const BOB = "00000000-0000-4000-8000-0000000c0e02";
const NOW = new Date("2027-01-03T01:00:00Z");
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let client: Awaited<ReturnType<typeof createTestDatabase>>["client"];
let first: string;
let second: string;

interface Item {
  security: string;
  next: { step: string; who: string };
}
interface Result {
  count: number;
  waitingForOllie: number;
  doNext: Item | null;
  companies: Item[];
}
const call = async (userId: string, name: string, input: unknown = {}) => {
  const outcome = await runTool(ORION_TOOLS.find((t) => t.name === name)!, { db, userId, origin: "https://orion.example", now: NOW }, input);
  if (!outcome.ok) throw new Error(JSON.stringify(outcome));
  return outcome.result;
};
const list = async (userId = ALICE) => (await call(userId, "list_new_companies")) as Result;

beforeAll(async () => {
  const t = await createTestDatabase();
  ({ db, client } = t);
  await createUser(t.client, ALICE, "alice-new@example.com");
  await createUser(t.client, BOB, "bob-new@example.com");
  const securities = securityMasterRepository(db);
  first = (await securities.ensure({ exchangeCode: "ASX", ticker: "EGX", name: "Example One", type: "stock", currency: "AUD" }, ALICE, "test")).id;
  second = (await securities.ensure({ exchangeCode: "NYSE", ticker: "EXTW", name: "Example Two Inc", type: "stock", currency: "USD" }, ALICE, "test")).id;
  const ideas = ideasRepository(db, ALICE);
  for (const [i, id] of [first, second].entries()) {
    const signal = prescreenSignal({ total: "80", grade: "B", rank: i + 1, ranked: 100, measured: 8, factors: 10, period: "CY2025", periodEnd: plainDate("2025-12-31"), valueLines: ["Return on capital 20%"], strongest: "Profitability", weakest: "Growth" });
    await ideas.recordSignal(id, signal, "prescreen:CY2025", plainDate("2027-01-02"));
  }
});

describe("list_new_companies", () => {
  it("lists what Orion found, best first, with research as the first step", async () => {
    const r = await list();
    expect(r.companies.map((c) => c.security)).toEqual(["ASX:EGX", "NYSE:EXTW"]);
    expect(r.doNext).toMatchObject({ security: "ASX:EGX", next: { step: "research", who: "claude" } });
  });

  it("puts a company ollie asked for first, and leaves out one that is not for them", async () => {
    const carol = "00000000-0000-4000-8000-0000000c0e03";
    await createUser(client, carol, "carol-new@example.com");
    const ideas = ideasRepository(db, carol);
    const day = plainDate("2027-01-02");
    for (const id of [first, second]) await ideas.addStep(id, { stage: "spotted", reason: "Made up", source: "Test", occurredOn: day });
    expect((await list(carol)).doNext?.security).toBe("NYSE:EXTW");
    await ideas.addStep(first, { ...IDEA_CHOICES.research_next, occurredOn: day });
    expect((await list(carol)).companies.map((c) => c.security)).toEqual(["ASX:EGX", "NYSE:EXTW"]);
    expect((await list(carol)).doNext?.security).toBe("ASX:EGX");
    await ideas.addStep(first, { ...IDEA_CHOICES.not_for_me, occurredOn: day });
    expect((await list(carol)).companies.map((c) => c.security)).toEqual(["NYSE:EXTW"]);
  });

  it("moves on once drafts are in, and finishes a started company before a new one", async () => {
    await call(ALICE, "save_research_draft", { file: JSON.stringify(exampleResearchFile()) });
    const waiting = await list();
    expect(waiting.companies[0]).toMatchObject({ security: "ASX:EGX", next: { step: "wait_for_data", who: "orion" } });
    expect(waiting.doNext).toMatchObject({ security: "NYSE:EXTW", next: { step: "research" } });

    await pricesRepository(db).upsert(first, [{ date: plainDate("2027-01-01"), open: null, high: null, low: null, close: toDecimal("10"), adjustedClose: null, volume: null, currency: "AUD" as const }], { provider: "test", licence: "personal", retrievedAt: NOW });
    expect((await list()).doNext).toMatchObject({ security: "ASX:EGX", next: { step: "valuation" } });

    await valuationDraftsRepository(db, ALICE).create({ securityId: first, inputs: exampleValuationInputs, source: "test" });
    expect((await list()).doNext).toMatchObject({ security: "ASX:EGX", next: { step: "bear_case" } });
  });

  it("leaves out ideas ollie dropped, and other people's ideas", async () => {
    await ideasRepository(db, ALICE).addStep(second, { stage: "dropped", reason: "Not for me.", occurredOn: plainDate("2027-01-03") });
    expect((await list()).companies.map((c) => c.security)).toEqual(["ASX:EGX"]);
    expect(await list(BOB)).toMatchObject({ count: 0, doNext: null, companies: [] });
  });
});
