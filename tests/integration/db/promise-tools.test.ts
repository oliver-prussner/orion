import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { credibilityRepository } from "@/core/db/repositories/credibility";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies, guidance and pages only.
const ALICE = "00000000-0000-4000-8000-0000000d1921";
const BOB = "00000000-0000-4000-8000-0000000d1922";
const NOW = new Date("2027-01-20T01:00:00Z");
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const ids = new Map<string, string>();
const call = (name: string, input: unknown = {}, userId = ALICE) => runTool(ORION_TOOLS.find((t) => t.name === name)!, { db, userId, origin: "https://orion.example", now: NOW }, input);

const PAGES: Record<string, string> = {
  "https://guider.example/fy25": "<p>FY26 production guidance is 180,000–200,000 ounces</p><p>at costs of $1,900 to $2,000 an ounce.</p><p>First gold from the North pit is expected by March 2026.</p><p>We expect sales of at least $900 million in FY27.</p>",
  "https://guider.example/fy26": "<p>Full year production was 172,500 ounces at a cost of $1,880 an ounce.</p><p>First gold from the North pit was poured on 20 April 2026.</p>",
};
const from = (quote: string, url = "https://guider.example/fy25") => ({ quote, url, where: "Results release" });
const LATER = "https://guider.example/fy26";
const output = {
  security: "ASX:GDR", statement: "FY26 production of 180,000 to 200,000 ounces", madeOn: "2025-08-20", dueBy: "2026-06-30",
  ...from("production guidance is 180,000-200,000 ounces"), target: { low: "180000", high: "200000", unit: "ounces", better: "higher" },
  outcome: { ...from("Full year production was 172,500 ounces", LATER), publishedOn: "2026-08-19", actual: "172500" },
};
const costs = { ...output, statement: "FY26 costs of $1,900 to $2,000 an ounce", ...from("costs of $1,900 to $2,000 an ounce"), target: { low: "1900", high: "2000", unit: "A$ an ounce", better: "lower" }, outcome: { ...from("at a cost of $1,880 an ounce", LATER), publishedOn: "2026-08-19", actual: "1880" } };
const firstGold = { security: "ASX:GDR", statement: "First gold from the North pit by March 2026", madeOn: "2025-08-20", dueBy: "2026-03-31", ...from("First gold from the North pit is expected by March 2026") };
const sales = { security: "ASX:GDR", statement: "FY27 sales of at least $900 million", madeOn: "2025-08-20", dueBy: "2027-06-30", ...from("sales of at least $900 million in FY27"), target: { low: "900", unit: "A$ million", better: "higher" } };

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice-promises@example.com");
  await createUser(client, BOB, "bob-promises@example.com");
  const rows = await client.query<{ id: string; ticker: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select e.id, v.t, 'Made-up ' || v.t, v.k::security_type, 'AUD' from exchanges e, (values ('GDR', 'stock'), ('EMP', 'stock'), ('FND', 'etf')) v(t, k) where e.code = 'ASX' returning id, ticker`);
  for (const r of rows.rows) ids.set(r.ticker, r.id);
  const lists = watchlistsRepository(db, ALICE);
  const list = (await lists.createWatchlist({ name: "Ideas" })).id;
  for (const id of ids.values()) await lists.addItem({ watchlistId: list, securityId: id });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => (PAGES[url] ? new Response(PAGES[url], { headers: { "content-type": "text/html" } }) : new Response("", { status: 404 }))));
}, 60_000);
afterAll(() => vi.unstubAllGlobals());

describe("management promises Claude records (D-192)", () => {
  it("refuses a quote that is not on the page, a number not in the quote and an early verdict, saving nothing", async () => {
    const wrongs = [
      { ...output, quote: "production guidance is 210,000-220,000 ounces", target: { ...output.target, low: "210000", high: "220000" } },
      { ...output, target: { ...output.target, low: "150000" } },
      { ...output, outcome: { ...output.outcome, actual: "190000" } },
      { ...output, outcome: { ...output.outcome, publishedOn: "2026-05-01" } },
      { ...output, outcome: { ...output.outcome, actual: undefined, result: "delivered" } },
      { ...output, target: { high: "200000", unit: "ounces", better: "higher" } },
      { ...output, url: "https://www.asx.com.au/x.pdf" },
      { ...output, url: "https://guider.example/gone" },
      { ...firstGold, outcome: { ...from("First gold from the North pit was poured on 20 April 2026", LATER), publishedOn: "2026-02-01", result: "missed" } },
    ];
    for (const wrong of wrongs) expect(await call("save_management_promises", { promises: [sales, wrong] }), JSON.stringify(wrong)).toMatchObject({ ok: false });
    expect(await credibilityRepository(db, ALICE).all()).toEqual([]);
  });

  it("records them with Orion's own verdict on the numbers, once, for this user alone", async () => {
    expect(await call("save_management_promises", { promises: [output, costs, firstGold, sales] })).toMatchObject({
      ok: true,
      result: { saved: 4, outcomes: 2, alreadyRecorded: 0, results: [{ result: "partly" }, { result: "delivered" }, { result: "open" }, { result: "open" }] },
    });
    expect(await call("save_management_promises", { promises: [{ ...output, statement: "Gold output for FY26" }] })).toMatchObject({ result: { saved: 0, alreadyRecorded: 1 } });
    expect(await call("list_management_promises", { security: "ASX:GDR" }, BOB)).toMatchObject({ result: { kept: null, promises: [] } });
    const audit = await client.query<{ actor: string }>("select distinct actor from audit_log where entity_type = 'management_promises'");
    expect(audit.rows).toEqual([{ actor: "system" }]);
  });

  it("lists what is past due and who has no record, and takes a late outcome", async () => {
    const list = (await call("list_management_promises")) as { result: { lookUp: { promiseId: string }[] } };
    expect(list).toMatchObject({ result: { pastDue: 1, lookUp: [{ security: "ASX:GDR", statement: firstGold.statement, pastDue: true }], noRecord: ["ASX:EMP"] } });
    const outcome = { promiseId: list.result.lookUp[0]!.promiseId, ...from("First gold from the North pit was poured on 20 April 2026", LATER), publishedOn: "2026-04-20", result: "partly" };
    expect(await call("save_management_promises", { outcomes: [outcome] })).toMatchObject({ ok: true, result: { saved: 0, outcomes: 1 } });
    expect(await call("save_management_promises", { outcomes: [outcome] })).toMatchObject({ ok: false });
    expect(await call("list_management_promises", { security: "ASX:GDR" })).toMatchObject({ result: { kept: "67% of 3", delivered: 1, partly: 2, open: 1, pastDue: 0 } });
  });

  it("lets ollie take back an outcome Claude recorded, and nothing else", async () => {
    const repo = credibilityRepository(db, ALICE);
    const late = (await repo.forSecurity(ids.get("GDR")!)).find((p) => p.statement === firstGold.statement)!;
    await expect(client.query("update management_promises set outcome = 'delivered' where id = $1", [late.id])).rejects.toThrow(/permanent record/);
    await expect(client.query("update management_promises set outcome = null, resolved_on = null, resolution_source = null, actual = null, outcome_by = null, statement = 'Changed' where id = $1", [late.id])).rejects.toThrow(/Only the outcome/);
    expect(await credibilityRepository(db, BOB).undoClaudeOutcome(late.id)).toBe(false);
    expect(await repo.undoClaudeOutcome(late.id)).toBe(true);
    await repo.resolve(late.id, { outcome: "missed", resolvedOn: late.resolvedOn!, resolutionSource: "April report" });
    expect(await repo.undoClaudeOutcome(late.id)).toBe(false);
  });
});
