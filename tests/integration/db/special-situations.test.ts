import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { universeRepository } from "@/core/db/repositories/universe";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies only.
const ALICE = "00000000-0000-4000-8000-0000000f6501";
const NOW = new Date("2027-01-20T01:00:00Z");
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

const call = (name: string, input: unknown) => runTool(ORION_TOOLS.find((t) => t.name === name)!, { db, userId: ALICE, origin: "https://orion.example", now: NOW }, input);
const scanned = (finished: string, result: unknown) =>
  client.query(`insert into jobs (type, status, payload, result, idempotency_key, finished_at) values ('scan-insider-buying', 'succeeded', '{}', $1, $2, $3)`, [JSON.stringify(result), finished, finished]);

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice-situations@example.com");
  await universeRepository(db).saveCompanies(
    [
      { cik: "11", name: "Cluster Corp", ticker: "CLST", exchange: "Nasdaq" },
      { cik: "22", name: "Single Corp", ticker: "SNGL", exchange: "NYSE" },
    ],
    new Date("2026-12-01T00:00:00Z"),
  );
}, 60_000);

afterEach(() => vi.unstubAllGlobals());

describe("list_special_situations (D-165)", () => {
  it("says so while the daily scan has kept nothing", async () => {
    await scanned("2027-01-10T05:00:00Z", { filed: "2027-01-08", signals: 0 });
    expect(await call("list_special_situations", { kind: "insider_buying" })).toMatchObject({ ok: true, result: { found: 0, note: expect.stringContaining("not kept a list yet") } });
  });

  it("lists insider buying from the daily scans, each company at its newest reading, most buyers first", async () => {
    const row = { cik: "11", buyers: 2, totalUsd: "90000", onePrice: false, lateReport: false };
    await scanned("2027-01-12T05:00:00Z", { filed: "2027-01-11", buying: [row] });
    await scanned("2027-01-13T05:00:00Z", { filed: "2027-01-12", buying: [{ ...row, buyers: 3, totalUsd: "120000" }, { ...row, cik: "22", buyers: 1, totalUsd: "900000", lateReport: true }] });
    expect(await call("list_special_situations", { kind: "insider_buying" })).toMatchObject({
      result: { found: 2, companies: [{ security: "NASDAQ:CLST", buyers: 3, boughtUsd: "120000", asOf: "2027-01-12" }, { security: "NYSE:SNGL", reportedLateThisYear: true }] },
    });
  });

  it("matches SEC's answer to listings and leaves out companies already looked at", async () => {
    const hit = (cik: string, n: number) => ({ _id: `0000000001-27-00000${n}:a.htm`, _source: { ciks: [cik], display_names: [`Co ${cik}  (OLD${cik})  (CIK 00000000${cik})`], form: "8-K", file_type: "8-K", file_date: "2027-01-15", adsh: `0000000001-27-00000${n}`, items: ["2.05"], sics: ["1000"] } });
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ hits: { total: { value: 3 }, hits: [hit("11", 1), hit("22", 2), hit("33", 3)] } })));
    const saved = await call("save_first_looks", { looks: [{ security: "NASDAQ:CLST", companyName: "Cluster Corp", lookedOn: "2027-01-18", verdict: "set_aside", currency: "USD", price: "10", priceDate: "2027-01-18", reason: "Made-up reason for the test." }] });
    expect(saved).toMatchObject({ ok: true });
    expect(await call("list_special_situations", { kind: "unit_closed" })).toMatchObject({ ok: true, result: { found: 2, leftOutAlreadyLookedAt: 1, companies: [{ security: "NYSE:SNGL", name: "Co 22", items: ["2.05"] }, { security: null, tickers: ["OLD33"] }] } });
    expect(await call("list_special_situations", { kind: "unit_closed", includeLookedAt: true })).toMatchObject({ result: { found: 3, companies: [{ verdict: "set_aside" }, {}, {}] } });
  });

  it("lists first share sales with their price, without blank-cheque companies", async () => {
    vi.stubEnv("SEC_USER_AGENT", "Test test@example.com");
    const hit = (cik: string, n: number, sic: string) => ({ _id: `0000000001-27-00001${n}:p.htm`, _source: { ciks: [cik], display_names: [`New ${cik}  (CIK 00000000${cik})`], form: "424B4", file_type: "424B4", file_date: "2027-01-15", adsh: `0000000001-27-00001${n}`, items: [], sics: [sic] } });
    vi.stubGlobal("fetch", async (url: string) => (url.includes("search-index") ? new Response(JSON.stringify({ hits: { total: { value: 2 }, hits: [hit("44", 1, "3714"), hit("55", 2, "6770")] } })) : new Response("<p>The initial public offering price is $17.00 per share.</p>")));
    expect(await call("list_special_situations", { kind: "new_listing", days: 500 })).toMatchObject({ ok: true, result: { found: 1, companies: [{ security: null, name: "New 44", offerPrice: "17.00" }] } });
    vi.unstubAllEnvs();
  });

  it("asks SEC by the company's own number when its ticker is known", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(new URL(url).search);
      return new Response(JSON.stringify({ hits: { total: { value: 0 }, hits: [] } }));
    });
    await call("search_us_filings", { words: "made up", company: "clst" });
    await call("search_us_filings", { words: "made up", company: "ZZZQ" });
    expect(asked[0]).toContain("ciks=0000000011");
    expect(asked[0]).not.toContain("entityName");
    expect(asked[1]).toContain("entityName=ZZZQ");
  });
});
