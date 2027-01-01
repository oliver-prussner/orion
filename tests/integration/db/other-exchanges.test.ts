import { beforeAll, describe, expect, it } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { LISTING_EXCHANGE_CODES, LISTING_EXCHANGES } from "@/core/marketdata/exchanges";
import { dateInTimeZone } from "@/core/finance";
import { exampleBearCaseFile } from "@/core/research/fixtures/example-bear-case";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";
import { loadStaleResearch } from "@/core/research/staleness-load";
import { exampleStatementsFile } from "@/core/statements/fixtures/example-statements";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies and figures (D-166).
const ALICE = "00000000-0000-4000-8000-0000000c1f01";
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

const call = (name: string, input: unknown, now = new Date()) => runTool(ORION_TOOLS.find((t) => t.name === name)!, { db, userId: ALICE, origin: "https://orion.example", now }, input);
const research = (security: object) => call("save_research_draft", { file: JSON.stringify({ ...exampleResearchFile(), security }) });
const held = async (exchange: string, code: string) => (await securityMasterRepository(db).findActive(exchange, [code])).get(code);
const LONDON = { exchange: "LSE", code: "MUP", name: "Made-up Magazines plc" };

beforeAll(async () => {
  const t = await createTestDatabase();
  db = t.db;
  await createUser(t.client, ALICE, "alice-exchanges@example.com");
});

describe("a full case on an exchange Orion does not follow", () => {
  it("saves research, valuation, bear case and accounts for a London company", async () => {
    expect(await call("save_bear_case", { file: JSON.stringify({ ...exampleBearCaseFile(), security: LONDON }) })).toMatchObject({ ok: false, message: expect.stringContaining("Save its research first") });
    expect(await research(LONDON)).toMatchObject({ ok: true });
    expect(await held("LSE", "MUP")).toMatchObject({ currency: "GBP" });
    expect(await call("save_valuation_draft", { security: "LSE:MUP", inputs: { ...exampleValuationInputs, currency: "GBP" } })).toMatchObject({ ok: true, result: { security: "LSE:MUP", currency: "GBP" } });
    expect(await call("save_bear_case", { file: JSON.stringify({ ...exampleBearCaseFile(), security: LONDON }) })).toMatchObject({ ok: true, result: { security: "LSE:MUP" } });
    expect(await call("save_statements", { file: JSON.stringify({ ...exampleStatementsFile(), company: LONDON }) })).toMatchObject({ ok: true });
  });

  it("refuses a London price given in pence", async () => {
    const saved = await call("save_valuation_draft", { security: "LSE:MUP", inputs: { ...exampleValuationInputs, currency: "GBP" } });
    const bull = Number((saved as { result: { valuePerShare: { bull: string } } }).result.valuePerShare.bull);
    const priced = (price: number) => call("save_valuation_draft", { security: "LSE:MUP", inputs: { ...exampleValuationInputs, currency: "GBP", price: price.toFixed(2) } });
    expect(await priced(bull * 30)).toMatchObject({ ok: false, message: expect.stringContaining("probably in pence") });
    expect(await priced(bull * 2)).toMatchObject({ ok: true });
  });

  it("does not wait for a price that never comes", async () => {
    expect(await call("suggest_company", { security: "LSE:MUP", why: "Made-up reason that is long enough.", foundIn: "Made-up list" })).toMatchObject({ ok: true, result: { price: expect.stringContaining("reads their price only once") } });
    const list = (await call("list_new_companies", {})) as { result: { companies: { security: string; next: { step: string } }[] } };
    expect(list.result.companies.find((c) => c.security === "LSE:MUP")!.next.step).toBe("quality_score");
  });

  it("scores it on the price saved with the valuation", async () => {
    const price = "7.50";
    expect(await call("save_valuation_draft", { security: "LSE:MUP", inputs: { ...exampleValuationInputs, currency: "GBP", price, priceDate: dateInTimeZone(new Date(), "Australia/Sydney") } })).toMatchObject({ ok: true });
    expect(await call("save_score_draft", { security: "LSE:MUP", kind: "opportunity", templateId: "opportunity", judgements: [{ key: "portfolio_fit", score: 7.5, reason: "Made-up." }] })).toMatchObject({ ok: true });
    const text = JSON.stringify(await call("explain_score", { security: "LSE:MUP", kind: "opportunity" }));
    expect(text).toMatch(/price [^"]*7\.50 on/);
  });

  it("asks for a look at its valuation after 30 days, and takes a note that nothing changed", async () => {
    const mup = (await held("LSE", "MUP"))!;
    const asOf = dateInTimeZone(new Date(), "Australia/Sydney");
    await valuationsRepository(db, ALICE).saveVersion({ securityId: mup.id, asOf, dataSnapshot: {}, inputs: { ...exampleValuationInputs, currency: "GBP" } });
    const later = new Date(Date.now() + 40 * 24 * 3600 * 1000);
    expect((await loadStaleResearch(db, ALICE, asOf)).map((i) => i.code)).not.toContain("MUP");
    expect((await loadStaleResearch(db, ALICE, dateInTimeZone(later, "Australia/Sydney"))).find((i) => i.code === "MUP")!.triggers.map((t) => t.kind)).toEqual(["no_feed"]);
    const noted = await call("save_news_check", { security: "LSE:MUP", note: "Made-up: the price barely moved and no results came out.", sourceUrl: "https://example.com/mup" }, later);
    expect(noted).toMatchObject({ ok: true, result: { covers: [{ text: expect.stringContaining("nobody has looked since") }] } });
  });

  it("takes the shares' own currency there, but not on an exchange Orion follows", async () => {
    expect(await research({ exchange: "LSE", code: "MUD", name: "Made-up Dollar Fund", currency: "USD" })).toMatchObject({ ok: true });
    expect(await held("LSE", "MUD")).toMatchObject({ currency: "USD" });
    expect(await research({ exchange: "ASX", code: "MUD", name: "Made-up Dollar Fund", currency: "USD" })).toMatchObject({ ok: false });
  });

  it("lists shares in their exchange's currency when a look is priced from its US-traded shares (D-179)", async () => {
    const look = { name: "Made-up Gold", lookedOn: "2027-01-01", price: "1.90", priceDate: "2026-12-31", currency: "USD", bear: "1", base: "2", bull: "3", verdict: "on_hold", reason: "Made-up: waits for a court.", lookAgainBelow: "1.56" };
    expect(await call("save_first_looks", { looks: [{ ...look, security: "TSXV:MUG" }, { ...look, security: "LSE:MUG" }, { ...look, security: "TSX:MUG.U" }] }, new Date("2027-01-02T01:00:00Z"))).toMatchObject({ ok: true, result: { priceNotWatched: expect.stringMatching(/^TSXV:MUG: /) } });
    expect([(await held("TSXV", "MUG"))!.currency, (await held("LSE", "MUG"))!.currency, (await held("TSX", "MUG.U"))!.currency]).toEqual(["CAD", "USD", "USD"]);
  });

  it("has every exchange in the database, in its usual currency", async () => {
    for (const exchange of LISTING_EXCHANGE_CODES) {
      const s = await securityMasterRepository(db).ensure({ exchangeCode: exchange, ticker: "MUX", name: "Made-up Everywhere", type: "stock", currency: LISTING_EXCHANGES[exchange] }, ALICE, "test");
      expect(s.ticker).toBe("MUX");
    }
  });

  it("takes the names data sites use for these exchanges", async () => {
    const look = { name: "Made-up Aim plc", lookedOn: "2026-12-01", price: "1.20", priceDate: "2026-12-01", verdict: "on_hold", reason: "Made-up reason for the test." };
    expect(await call("save_first_looks", { looks: [{ ...look, security: "aim:MUAIM" }, { ...look, security: "ETR:MUE" }] })).toMatchObject({ ok: true });
    expect(await call("list_first_looks", { securities: ["AIM:MUAIM", "XETRA:MUE"] })).toMatchObject({ result: { neverLookedAt: [], looks: [{ currency: expect.any(String) }, {}] } });
    expect(await call("get_valuations", { security: "LON:MUAIM" })).toMatchObject({ ok: true });
    expect(await call("save_first_looks", { looks: [{ ...look, security: "MOON:MU" }] })).toMatchObject({ ok: false });
  });

  it("tells the writer about pence and prices only where it matters", async () => {
    const text = async (tool: string, exchange: string) => ((await call(tool, { exchange, code: "MUP", name: "Made-up" })) as { result: { instructions: string } }).result.instructions;
    for (const tool of ["get_research_instructions", "get_bear_case_instructions"]) {
      expect(await text(tool, "LSE")).toContain("in pounds, so 250p is 2.50");
      expect(await text(tool, "TSX")).toContain("Orion collects no accounts or announcements");
      expect(await text(tool, "NZX")).toContain("Orion collects no prices");
      expect(await text(tool, "ASX")).not.toContain("Orion collects no");
    }
  });
});
