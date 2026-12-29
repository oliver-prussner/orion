import { beforeAll, expect, it } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { pricesRepository } from "@/core/db/repositories/prices";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { jobs } from "@/core/db/schema";
import { universeRepository } from "@/core/db/repositories/universe";
import { plainDate, toDecimal } from "@/core/finance";
import { loadNewCompanies } from "@/core/research/new-companies-load";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies.
const ALICE = "00000000-0000-4000-8000-0000000f3b01";
const NOW = new Date("2027-01-10T01:00:00Z");
const DAY = plainDate("2027-01-10");
const WHY = "Made-up: sales grew by a third and the price is eight times profit.";
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const ids = new Map<string, string>();

const suggest = (security: string) => runTool(ORION_TOOLS.find((t) => t.name === "suggest_company")!, { db, userId: ALICE, origin: "https://orion.example", now: NOW }, { security, why: WHY, foundIn: "a made-up letter" });
const wantsPrice = async (ticker: string) => (await pricesRepository(db).syncTargets("eodhd")).some((t) => t.ticker === ticker);

beforeAll(async () => {
  const t = await createTestDatabase();
  db = t.db;
  await createUser(t.client, ALICE, "alice-suggest@example.com");
  const master = securityMasterRepository(db);
  for (const ticker of ["USA", "NOPE", ...Array.from({ length: 10 }, (_, i) => `X${i}`)]) {
    ids.set(ticker, (await master.ensure({ exchangeCode: "NASDAQ", ticker, name: `${ticker} Example Inc`, type: "stock", currency: "USD" }, ALICE, "test")).id);
  }
  ids.set("AUS", (await master.ensure({ exchangeCode: "ASX", ticker: "AUS", name: "Aus Example Ltd", type: "stock", currency: "AUD" }, ALICE, "test")).id);
});

it("lists a company Claude found, and fetches its accounts now and its price once", async () => {
  expect(await wantsPrice("USA")).toBe(false);
  expect(await suggest("NASDAQ:USA")).toMatchObject({ ok: true, result: { added: true, accounts: expect.stringContaining("SEC") } });
  expect(await loadNewCompanies(db, ALICE, NOW)).toMatchObject([{ security: "NASDAQ:USA", why: WHY, foundByOrion: false }]);
  expect((await db.select().from(jobs)).map((j) => j.type)).toEqual(["sync-statements"]);
  expect(await wantsPrice("USA")).toBe(true);

  // Asking again adds nothing.
  expect(await suggest("NASDAQ:USA")).toMatchObject({ ok: true, result: { added: false } });
  expect(await db.select().from(jobs)).toHaveLength(1);
  expect(await ideasRepository(db, ALICE).history(ids.get("USA")!)).toHaveLength(1);

  // One year of prices is enough until someone researches it.
  await pricesRepository(db).upsert(ids.get("USA")!, [{ date: plainDate("2027-01-08"), open: null, high: null, low: null, close: toDecimal("9"), adjustedClose: null, volume: null, currency: "USD" as const }], { provider: "test", licence: "personal", retrievedAt: NOW });
  expect(await wantsPrice("USA")).toBe(false);
});

it("adds a listed US company Orion knows only from SEC's list, and no other", async () => {
  await universeRepository(db).saveCompanies([
    { cik: "21", name: "Fresh Example Corp", ticker: "FRSH-B", exchange: "Nasdaq" },
    { cik: "22", name: "Counter Example Corp", ticker: "OTCX", exchange: "OTC" },
  ], NOW);
  const search = (query: string) => runTool(ORION_TOOLS.find((t) => t.name === "search_securities")!, { db, userId: ALICE, origin: "https://orion.example", now: NOW }, { query });
  expect(await search("fresh")).toMatchObject({ result: [{ code: "NASDAQ:FRSH.B", addWith: "suggest_company" }] });
  expect(await suggest("NYSE:FRSH.B")).toMatchObject({ ok: false });
  expect(await suggest("NASDAQ:OTCX")).toMatchObject({ ok: false });
  expect(await suggest("NASDAQ:FRSH.B")).toMatchObject({ ok: true, result: { added: true, name: "Fresh Example Corp" } });
  const [found, ...rest] = ((await search("FRSH.B")) as unknown as { result: object[] }).result;
  expect(found).not.toHaveProperty("addWith");
  expect(rest).toEqual([]);
});

it("shows the US company with the very ticker, however many ASX names hold its letters", async () => {
  const master = securityMasterRepository(db);
  for (let i = 0; i < 22; i++) await master.ensure({ exchangeCode: "ASX", ticker: `A${String(i).padStart(2, "0")}`, name: `Made-up Mustralia ${i} Limited`, type: "stock", currency: "AUD" }, ALICE, "test");
  await master.ensure({ exchangeCode: "ASX", ticker: "ZZY", name: "Made-up Stralia Holdings", type: "stock", currency: "AUD" }, ALICE, "test");
  await universeRepository(db).saveCompanies([{ cik: "31", name: "Learning Example Inc", ticker: "STRAL", exchange: "Nasdaq" }], NOW);
  const found = await runTool(ORION_TOOLS.find((t) => t.name === "search_securities")!, { db, userId: ALICE, origin: "https://orion.example", now: NOW }, { query: "stral" });
  const codes = (found as unknown as { result: { code: string }[] }).result.map((r) => r.code);
  // A name with a word starting with the letters comes before names that only hold them.
  expect(codes[0]).toBe("ASX:ZZY");
  expect(codes).toContain("NASDAQ:STRAL");
  expect(codes).toHaveLength(20);
});

it("asks SEC for nothing about an ASX company", async () => {
  expect(await suggest("ASX:AUS")).toMatchObject({ ok: true, result: { added: true, accounts: expect.stringContaining("get_statements_instructions") } });
  expect(await db.select().from(jobs)).toHaveLength(2);
});

it("never brings back a company ollie dropped, and stops at ten a day", async () => {
  const ideas = ideasRepository(db, ALICE);
  await ideas.addStep(ids.get("NOPE")!, { stage: "spotted", reason: "Made-up.", source: "Made-up", occurredOn: DAY });
  await ideas.addStep(ids.get("NOPE")!, { stage: "dropped", reason: "Not for me.", occurredOn: DAY });
  expect(await suggest("NASDAQ:NOPE")).toMatchObject({ ok: false });
  expect(await wantsPrice("NOPE")).toBe(false);

  for (let i = 0; i < 7; i++) expect(await suggest(`NASDAQ:X${i}`)).toMatchObject({ ok: true });
  expect(await suggest("NASDAQ:X7")).toMatchObject({ ok: false });
});
