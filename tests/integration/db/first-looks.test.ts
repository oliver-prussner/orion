import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { firstLooksRepository } from "@/core/db/repositories/first-looks";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { loadWeeklyBriefing } from "@/core/briefing/load";
import { universeRepository } from "@/core/db/repositories/universe";
import { plainDate } from "@/core/finance";
import { loadNewCompanies } from "@/core/research/new-companies-load";
import { syncRoughPricesHandler } from "@/core/jobs/handlers/sync-rough-prices";
import type { JobContext } from "@/core/jobs/runner";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies.
const ALICE = "00000000-0000-4000-8000-0000000f3c01";
const BOB = "00000000-0000-4000-8000-0000000f3c02";
const NOW = new Date("2027-01-10T01:00:00Z");
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

const call = (name: string, input: unknown, now = NOW, userId = ALICE) => runTool(ORION_TOOLS.find((t) => t.name === name)!, { db, userId, origin: "https://orion.example", now }, input);
const look = { security: "NASDAQ:LOOK", name: "Look Example Inc", lookedOn: "2027-01-09", price: "10", priceDate: "2027-01-08", bear: "4", base: "9", bull: "15", verdict: "set_aside", reason: "Made-up: sales are flat and the price needs growth.", lookAgainBelow: "6.5" };

/** No test here reaches the real iShares lists. */
const offline = () => vi.stubGlobal("fetch", async () => new Response("", { status: 503 }));

beforeAll(async () => {
  offline();
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice-looks@example.com");
  await createUser(client, BOB, "bob-looks@example.com");
}, 60_000);
afterAll(() => vi.unstubAllGlobals());

describe("first looks (D-155)", () => {
  it("records a look once, keeps a second look beside the first, and lists the newest", async () => {
    expect(await call("save_first_looks", { looks: [look, { ...look, security: "asx:HLD", name: "Hold Example Ltd", verdict: "on_hold", bear: undefined, base: undefined, bull: undefined }] })).toMatchObject({ ok: true, result: { saved: 2, alreadyRecorded: 0 } });
    expect(await call("save_first_looks", { looks: [look] })).toMatchObject({ ok: true, result: { saved: 0, alreadyRecorded: 1 } });
    expect(await call("save_first_looks", { looks: [{ ...look, lookedOn: "2027-01-10", base: "12" }] })).toMatchObject({ ok: true, result: { saved: 1 } });

    const listed = await call("list_first_looks", {});
    expect(listed).toMatchObject({ ok: true, result: { counts: { full_case: 0, on_hold: 1, set_aside: 1 }, of: 2 } });
    // 12 / 10 - 1
    expect(listed).toMatchObject({ result: { looks: [{ security: "NASDAQ:LOOK", baseAgainstPrice: "0.2000", currency: "USD" }, { security: "ASX:HLD", roughValue: null, currency: "AUD" }] } });
    expect(await call("list_first_looks", { securities: ["NASDAQ:LOOK", "NYSE:NEW"] })).toMatchObject({ result: { neverLookedAt: ["NYSE:NEW"], looks: [{ lookedOn: "2027-01-10" }, { lookedOn: "2027-01-09" }] } });
  });

  it("fills in the name of a company Orion or SEC lists, and asks for one it does not know", async () => {
    await universeRepository(db).saveCompanies([{ cik: "31", name: "Listed Example Corp", ticker: "LSTD", exchange: "NYSE" }], NOW);
    const nameless = { ...look, name: undefined };
    expect(await call("save_first_looks", { looks: [{ ...nameless, security: "NYSE:LSTD" }] })).toMatchObject({ ok: true, result: { saved: 1 } });
    expect(await call("list_first_looks", { securities: ["NYSE:LSTD"] })).toMatchObject({ result: { looks: [{ name: "Listed Example Corp" }] } });
    expect(await call("save_first_looks", { looks: [{ ...nameless, security: "ASX:NONE" }] })).toMatchObject({ ok: false });
  });

  it("records a company on an exchange Orion does not follow, and never gives it a US company's price", async () => {
    await universeRepository(db).saveCompanies([{ cik: "32", name: "Same Code Corp", ticker: "SAME", exchange: "NYSE" }], NOW);
    await universeRepository(db).saveCloses(new Map([["SAME", { close: "6", on: plainDate("2027-01-09") }]]));
    const abroad = { ...look, name: "Abroad Example plc" };
    expect(await call("save_first_looks", { looks: [{ ...abroad, security: "LSE:SAME", currency: "USD" }, { ...abroad, security: "HKEX:0128" }, { ...abroad, security: "OTC:FREX" }] })).toMatchObject({ ok: true, result: { saved: 3 } });
    expect(await call("list_first_looks", { securities: ["LSE:SAME", "HKEX:0128", "OTC:FREX"] })).toMatchObject({ result: { lookAgainNow: [], neverLookedAt: [], looks: expect.arrayContaining([expect.objectContaining({ security: "LSE:SAME", currency: "USD" }), expect.objectContaining({ security: "HKEX:0128", currency: "HKD" }), expect.objectContaining({ security: "OTC:FREX", currency: "USD" })]) } });
    expect(await call("save_first_looks", { looks: [{ ...abroad, security: "NYSE:WRNG", currency: "GBP" }] })).toMatchObject({ ok: false });
    expect(await call("save_first_looks", { looks: [{ ...abroad, security: "MOON:WRNG" }] })).toMatchObject({ ok: false });
  });

  it("refuses values out of order, half a set of values, and dates that cannot be, saving nothing", async () => {
    const bad = (over: object) => call("save_first_looks", { looks: [{ ...look, security: "NYSE:BAD", ...over }] });
    for (const over of [{ bear: "10" }, { bull: undefined }, { lookedOn: "2027-01-11" }, { priceDate: "2027-01-10" }, { price: "0" }, { security: "BAD" }]) expect(await bad(over)).toMatchObject({ ok: false });
    expect(await call("list_first_looks", { securities: ["NYSE:BAD"] })).toMatchObject({ result: { looks: [] } });
  });

  it("takes a passed over company off the research list until ollie asks for it or half a year has gone", async () => {
    const sec = await securityMasterRepository(db).ensure({ exchangeCode: "NASDAQ", ticker: "LOOK", name: "Look Example Inc", type: "stock", currency: "USD" }, ALICE, "test");
    const ideas = ideasRepository(db, ALICE);
    await ideas.addStep(sec.id, { stage: "spotted", reason: "Made-up", source: "test", occurredOn: plainDate("2027-01-10") }, "system");
    expect(await loadNewCompanies(db, ALICE, NOW)).toMatchObject([{ next: { step: "looked_at", who: "orion" } }]);
    expect(await call("list_new_companies", {})).toMatchObject({ result: { doNext: null, researchFirst: [], companies: [{ firstLook: { verdict: "set_aside" } }] } });
    expect(await loadNewCompanies(db, ALICE, new Date("2027-08-01T01:00:00Z"))).toMatchObject([{ next: { step: "research" } }]);
    await ideas.addStep(sec.id, { stage: "triaged", reason: "Made-up", occurredOn: plainDate("2027-01-10") });
    expect(await loadNewCompanies(db, ALICE, NOW)).toMatchObject([{ next: { step: "research" } }]);
  });

  it("never reads another user's looks", async () => {
    expect(await firstLooksRepository(db, BOB).all()).toEqual([]);
    expect(await call("list_first_looks", { securities: ["NASDAQ:LOOK"] }, NOW, BOB)).toMatchObject({ result: { looks: [] } });
  });

  it("(D-156) reads SEC's newest file once and brings the company back to the research list", async () => {
    const universe = universeRepository(db);
    await universe.saveCompanies([{ cik: "77", name: "Fallen Example Inc", ticker: "FAL-B", exchange: "Nasdaq" }], NOW);
    await call("save_first_looks", { looks: [{ ...look, security: "NASDAQ:FAL.B" }, { ...look, security: "NASDAQ:SPLT", name: "Split Example Inc" }] });
    await universe.saveCompanies([{ cik: "78", name: "Split Example Inc", ticker: "SPLT", exchange: "Nasdaq" }], NOW);
    const sec = await securityMasterRepository(db).ensure({ exchangeCode: "NASDAQ", ticker: "FAL.B", name: "Fallen Example Inc", type: "stock", currency: "USD" }, ALICE, "test");
    await ideasRepository(db, ALICE).addStep(sec.id, { stage: "spotted", reason: "Made-up", source: "test", occurredOn: plainDate("2027-01-10") }, "system");
    const stepNow = async () => (await loadNewCompanies(db, ALICE, new Date("2027-02-20T01:00:00Z"))).find((c) => c.security === "NASDAQ:FAL.B")?.next.step;
    expect(await stepNow()).toBe("looked_at");

    const asked: string[] = [];
    const handler = syncRoughPricesHandler({
      universe,
      fetchCloses: async (half) => {
        asked.push(half);
        // At the price named; and a price cut to a fifth, as a share split does.
        return half === "202701b" ? new Map([["FALB", { close: "6.5000", on: plainDate("2027-01-29") }], ["SPLT", { close: "2.0000", on: plainDate("2027-01-29") }], ["NOBODY", { close: "1.0000", on: plainDate("2027-01-29") }]]) : null;
      },
    });
    const run = (day: string) => handler({ job: { payload: { day } } } as unknown as JobContext);
    expect(await run("2027-02-20")).toEqual({ file: "202701b", prices: 3, companies: 2 });
    expect(asked).toEqual(["202702b", "202702a", "202701b"]);
    expect(await run("2027-02-21")).toMatchObject({ readTo: "2027-01-29", skipped: expect.any(String) });

    expect(await stepNow()).toBe("research");
    expect(await call("list_first_looks", {})).toMatchObject({ result: { lookAgainNow: [{ security: "NASDAQ:FAL.B", laterClose: "6.5", laterCloseOn: "2027-01-29" }] } });
    // An older close never replaces a newer one.
    expect(await universe.saveCloses(new Map([["FALB", { close: "9", on: "2027-01-05" }]]))).toBe(0);
  });

  it("brings back an over-the-counter company from SEC's prices, never from a listed one with the same code (D-161)", async () => {
    await universeRepository(db).saveCompanies([{ cik: "33", name: "Counter Example Corp", ticker: "CNTR", exchange: "OTC" }, { cik: "34", name: "Listed Twin Corp", ticker: "TWIN", exchange: "Nasdaq" }], NOW);
    await universeRepository(db).saveCloses(new Map([["CNTR", { close: "6", on: plainDate("2027-01-09") }], ["TWIN", { close: "6", on: plainDate("2027-01-09") }]]));
    const counter = { ...look, name: "Counter Example Corp" };
    expect(await call("save_first_looks", { looks: [{ ...counter, security: "OTC:CNTR" }, { ...counter, security: "OTC:TWIN" }] })).toMatchObject({ ok: true, result: { saved: 2 } });
    const listed = await call("list_first_looks", { securities: ["OTC:CNTR", "OTC:TWIN"] });
    expect(listed).toMatchObject({ ok: true });
    expect(JSON.stringify((listed as { result: { lookAgainNow: unknown } }).result.lookAgainNow)).toMatch(/OTC:CNTR/);
    expect(JSON.stringify((listed as { result: { lookAgainNow: unknown } }).result.lookAgainNow)).not.toMatch(/TWIN/);
    const briefing = await loadWeeklyBriefing(db, ALICE, plainDate("2027-01-10"));
    expect(briefing.lookAgain).toContainEqual({ code: "OTC:CNTR", name: "Counter Example Corp", currency: "USD", close: "6", on: "2027-01-09", below: "6.5" });
    expect(briefing.headlines.find((h) => h.startsWith("Cheap enough for another look"))).toMatch(/OTC:CNTR/);
    expect(briefing.dateHasCome).toEqual([]);
    await call("save_first_looks", { looks: [{ ...look, security: "OTC:DATE", name: "Dated Example Corp", lookAgainWhen: "Its January 2027 result" }] });
    const waited = { waitedFor: "Its January 2027 result", by: "2027-01-31" };
    expect(await call("list_first_looks", { securities: ["OTC:DATE"] })).toMatchObject({ result: { dateHasCome: [] } });
    expect(await call("list_first_looks", { securities: ["OTC:DATE"] }, new Date("2027-02-02T01:00:00Z"))).toMatchObject({ result: { dateHasCome: [{ security: "OTC:DATE", ...waited }] } });
    const february = await loadWeeklyBriefing(db, ALICE, plainDate("2027-02-02"));
    expect(february.dateHasCome).toEqual([{ code: "OTC:DATE", name: "Dated Example Corp", ...waited }]);
    expect(february.headlines).toContain("What Claude was waiting for should be out: OTC:DATE. Worth another look.");
    expect((await loadWeeklyBriefing(db, ALICE, plainDate("2027-03-02"))).dateHasCome).toEqual([]);
    expect((await loadWeeklyBriefing(db, BOB, plainDate("2027-01-10"))).lookAgain).toEqual([]);
  });

  it("lists cheap US companies with more cash than loans, without those looked at (D-157)", async () => {
    const universe = universeRepository(db);
    const now = new Date("2027-01-10T01:00:00Z");
    await universe.saveCompanies([{ cik: "91", name: "Cheap Example Inc", ticker: "CHPA", exchange: "Nasdaq" }, { cik: "92", name: "Seen Example Inc", ticker: "CHPB", exchange: "NYSE" }], now);
    const line = (cik: string) => (metric: string, concept: string, period: string, value: string) => ({ cik, metric, concept, period, periodEnd: period.endsWith("I") ? "2025-12-31" : `${period.slice(2, 6)}-12-31`, value, accession: `a-${cik}` });
    for (const cik of ["91", "92"]) {
      const l = line(cik);
      await universe.saveFigures([l("revenue", "Revenues", "CY2025", "220000000"), l("operating_income", "OperatingIncomeLoss", "CY2025", "20000000"), l("net_income", "NetIncomeLoss", "CY2025", "14000000"), l("operating_cash_flow", "NetCashProvidedByUsedInOperatingActivities", "CY2025", "22000000"), l("capital_expenditure", "PaymentsToAcquirePropertyPlantAndEquipment", "CY2025", "4000000"), l("diluted_shares", "WeightedAverageNumberOfDilutedSharesOutstanding", "CY2025", "19000000"), l("cash", "CashAndCashEquivalentsAtCarryingValue", "CY2025Q4I", "40000000")], now);
    }
    await universe.saveCloses(new Map([["CHPA", { close: "7", on: "2026-12-14" }], ["CHPB", { close: "7", on: "2026-12-14" }]]));
    await call("save_first_looks", { looks: [{ ...look, security: "NYSE:CHPB", name: "Seen Example Inc" }] });
    const result = await call("list_cheap_companies", {});
    // 19m shares at $7 = $133m: 9.5 times $14m of profit, 7.4 times $18m of spare cash.
    expect(result).toMatchObject({ ok: true, result: { found: 1, leftOut: { alreadyLookedAt: 1 }, companies: [{ security: "NASDAQ:CHPA", marketValue: "133.0", timesProfit: "9.5", timesSpareCash: "7.4", timesSpareCashThreeYears: null, sharePay: null, loansAndFinanceLeases: "0.0", closeOn: "2026-12-14" }] } });
  });

  it("lists companies on hold by how near they are to their look-again price (D-170)", async () => {
    const CARA = "00000000-0000-4000-8000-0000000f5503";
    await createUser(client, CARA, "cara-looks@example.com");
    await universeRepository(db).saveCompanies(["NEARX", "FALLX", "SPLIX"].map((ticker, i) => ({ cik: `88${i}`, name: `${ticker} Example`, ticker, exchange: "Nasdaq" })), NOW);
    await universeRepository(db).saveCloses(new Map([["FALLX", { close: "6", on: plainDate("2027-01-29") }], ["SPLIX", { close: "2", on: plainDate("2027-01-29") }], ["NEARX", { close: "20", on: plainDate("2026-12-01") }]]));
    const at = (security: string, more: object = {}) => ({ security, name: "Made-up Example", lookedOn: "2027-01-10", price: "10", priceDate: "2027-01-09", verdict: "on_hold", reason: "Made-up reason for the test.", lookAgainBelow: "8", ...more });
    const looks = [at("ASX:FARX", { lookAgainBelow: "5" }), at("NASDAQ:NEARX"), at("NASDAQ:FALLX"), at("NASDAQ:SPLIX"), at("NASDAQ:NOPRX", { lookAgainBelow: undefined }), at("NASDAQ:ASIDX", { verdict: "set_aside" })];
    const feb = new Date("2027-02-02T01:00:00Z");
    expect(await call("save_first_looks", { looks }, feb, CARA)).toMatchObject({ ok: true });
    const all = (await call("list_look_again_prices", {}, feb, CARA)) as { result: { companies: { security: string }[] } };
    expect(all).toMatchObject({ ok: true, result: { of: 4, withoutPrice: 1, unread: [expect.stringContaining("IOZ"), expect.stringContaining("ISO")] } });
    // 6 against 8 is a quarter under; 10 against 8 a quarter over, from the look, since the stored close is older; the split-like one comes last.
    expect(all.result.companies).toMatchObject([
      { security: "NASDAQ:FALLX", price: "6", priceOn: "2027-01-29", readSince: true, above: "-0.250" },
      { security: "NASDAQ:NEARX", price: "10", priceOn: "2027-01-09", readSince: false, above: "0.250" },
      { security: "ASX:FARX", above: "1.000" },
      { security: "NASDAQ:SPLIX", maybeSplit: true },
    ]);
    expect(await call("list_look_again_prices", { withinPercent: 25, offset: 1, limit: 1 }, feb, CARA)).toMatchObject({ result: { of: 3, companies: [{ security: "NASDAQ:NEARX" }] } });
    expect(await call("list_look_again_prices", { verdict: "set_aside" }, feb, CARA)).toMatchObject({ result: { of: 1, companies: [{ security: "NASDAQ:ASIDX" }] } });
  });

  it("takes back a look saved by mistake, keeps the row, and leaves others and other users alone (D-174)", async () => {
    const DORA = "00000000-0000-4000-8000-0000000f5504";
    await createUser(client, DORA, "dora-looks@example.com");
    const slip = { ...look, security: "NYSE:SLIP", name: "Slip Example Inc", verdict: "on_hold", price: "52", base: "12" };
    await call("save_first_looks", { looks: [{ ...slip, price: "51.58" }, slip, { ...slip, base: "13" }] }, NOW, DORA);
    const take = (more: object = {}, userId = DORA) => call("withdraw_first_look", { security: "NYSE:SLIP", lookedOn: "2027-01-09", price: "52.0", reason: "Saved with a placeholder price.", ...more }, NOW, userId);
    expect(await take({ base: "12" }, BOB)).toMatchObject({ ok: false, message: expect.stringContaining("No such look") });
    expect(await take()).toMatchObject({ ok: false, message: expect.stringContaining("2 looks fit") });
    expect(await take({ base: "13" })).toMatchObject({ ok: true });
    expect(await take({ base: "12" })).toMatchObject({ ok: true, result: { withdrawn: "NYSE:SLIP", newestLookNow: { price: "51.58" } } });
    expect(await take({ base: "12" })).toMatchObject({ ok: false, message: expect.stringContaining("No such look") });
    expect(await call("list_first_looks", { securities: ["NYSE:SLIP"] }, NOW, DORA)).toMatchObject({ result: { counts: { on_hold: 1 }, looks: [{ price: "51.58" }] } });
    const { rows } = await client.query<{ withdrawn_reason: string | null }>("select withdrawn_reason from first_looks where ticker = 'SLIP' order by price");
    expect(rows.map((r) => r.withdrawn_reason)).toEqual([null, "Saved with a placeholder price.", "Saved with a placeholder price."]);
    const audit = await client.query("select 1 from audit_log where context = 'connector: withdraw_first_look'");
    expect(audit.rows).toHaveLength(2);
    // Saved again later, it counts as new.
    expect(await call("save_first_looks", { looks: [slip] }, NOW, DORA)).toMatchObject({ result: { saved: 1 } });
  });

  it("gives dated ASX closes from Orion's prices and iShares' lists, and names what neither has (D-175)", async () => {
    const list = (rows: string) => `Fund Holdings as of,"08-Jan-2027"\nTicker,Name,Price,Exchange,Currency\n${rows}`;
    const shorts = (day: string) => (day === "20270106" || day === "20251231" ? new Response(`Product,Product Code,Reported Short Positions,Total Product in Issue,% of Total Product in Issue Reported as Short Positions\r\nBIG EXAMPLE ORDINARY,BIGX,1000,${day === "20270106" ? 20_000_000 : 18_000_000},.005\r\n`) : new Response("", { status: 404 }));
    vi.stubGlobal("fetch", async (url: string) => (url.includes("asic.gov.au") ? shorts(/RR(\d+)/.exec(url)![1]!) : url.endsWith("robots.txt") ? new Response("") : new Response(list(url.includes("ISO_") ? '"SMLX","SMALL EXAMPLE","0.40","ASX - All Markets","AUD"' : '"BIGX","BIG EXAMPLE","12.30","ASX - All Markets","AUD"'))));
    try {
      expect(await call("get_asx_closes", { securities: ["ASX:SMLX", "ASX:BIGX", "ASX:TINYX"] })).toMatchObject({
        ok: true,
        result: { closes: [{ security: "ASX:SMLX", close: "0.4", on: "2027-01-08", rounded: true }, { security: "ASX:BIGX", close: "12.3" }], notFound: ["ASX:TINYX"], credit: expect.stringContaining("BlackRock"), shares: [{ security: "ASX:BIGX", millions: "20.000", on: "2027-01-06", yearBefore: "18.000 on 2025-12-31", marketValue: "246.0" }], sharesNotFound: ["ASX:SMLX", "ASX:TINYX"] },
      });
      expect(await call("get_asx_closes", { securities: ["NYSE:BIGX"] })).toMatchObject({ ok: false });
      // A passed-over company there is compared at that price too, once the list is newer than the look.
      const ERIN = "00000000-0000-4000-8000-0000000f5505";
      await createUser(client, ERIN, "erin-looks@example.com");
      const held = { ...look, currency: "AUD", verdict: "on_hold", lookedOn: "2027-01-05", priceDate: "2027-01-05", price: "0.50", lookAgainBelow: "0.40" };
      expect(await call("save_first_looks", { looks: [{ ...held, security: "ASX:SMLX" }, { ...held, security: "ASX:TINYX" }] }, NOW, ERIN)).toMatchObject({ ok: true });
      expect(await call("list_look_again_prices", {}, NOW, ERIN)).toMatchObject({ result: { companies: [{ security: "ASX:SMLX", price: "0.4", priceOn: "2027-01-08", readSince: true, above: "0.000" }, { security: "ASX:TINYX", price: "0.5", readSince: false }] } });
    } finally {
      offline();
    }
  });

  it("lists ASX companies with fewer shares than a year ago, without those looked at lately (made up)", async () => {
    const FAY = "00000000-0000-4000-8000-0000000f5506";
    await createUser(client, FAY, "fay-looks@example.com");
    const file = (counts: [number, number]) => `Product,Product Code,Reported Short Positions,Total Product in Issue,% of Total Product in Issue Reported as Short Positions\r\nSHRINK EXAMPLE ORDINARY,SHR,1000,${counts[0]},1.5\r\nLOOKED EXAMPLE ORDINARY,LKD,1000,${counts[1]},.5\r\n`;
    vi.stubGlobal("fetch", async (url: string) => (url.includes("RR20270106") ? new Response(file([19_000_000, 9_000_000])) : url.includes("RR20251230") || url.includes("RR20251231") ? new Response(file([20_000_000, 10_000_000])) : new Response("", { status: 404 })));
    try {
      await client.query("delete from provider_responses where provider = 'asic-short-selling'");
      expect(await call("save_first_looks", { looks: [{ ...look, currency: "AUD", verdict: "set_aside", lookedOn: "2027-01-05", priceDate: "2027-01-05", lookAgainBelow: "0.01", security: "ASX:LKD", name: "Looked Example" }] }, NOW, FAY)).toMatchObject({ ok: true });
      expect(await call("list_asx_share_changes", { kind: "fewer" }, NOW, FAY)).toMatchObject({ ok: true, result: { on: "2027-01-06", found: 1, leftOutAlreadyLookedAt: 1, companies: [{ security: "ASX:SHR", name: "SHRINK EXAMPLE", shares: "19.000", before: "20.000", change: "-0.050", shortPercent: "1.50" }] } });
      expect(await call("list_asx_share_changes", { kind: "more" }, NOW, FAY)).toMatchObject({ result: { found: 0 } });
    } finally {
      offline();
    }
  });

  it("opens empty on a database without the table or its newest column yet", async () => {
    await client.query("alter table first_looks drop column withdrawn_reason");
    expect(await firstLooksRepository(db, ALICE).all()).toEqual([]);
    await client.query("drop table first_looks");
    expect(await firstLooksRepository(db, ALICE).all()).toEqual([]);
  });
});
