import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { eventsRepository, sharedEventsRepository } from "@/core/db/repositories/events";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { withoutRepeats } from "@/core/events/routine";
import { plainDate } from "@/core/finance";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies and news only.
const ALICE = "00000000-0000-4000-8000-0000000f6401";
const BOB = "00000000-0000-4000-8000-0000000f6402";
const NOW = new Date("2027-01-20T01:00:00Z");
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const ids = new Map<string, string>();

const call = (name: string, input: unknown = {}, now = NOW, userId = ALICE) => runTool(ORION_TOOLS.find((t) => t.name === name)!, { db, userId, origin: "https://orion.example", now }, input);
const item = { security: "ASX:FOL", announcedOn: "2027-01-18", title: "Made-up Followed wins a five-year contract", category: "other", url: "https://followed.example/investors", publisher: "Made-up Followed" };
const readByOrion = (on: string, externalId: string, category: "other" | "results" = "other") =>
  sharedEventsRepository(db).record("financial-filings", [{ externalId, kind: "announcement", category, occurredOn: plainDate(on), publishedAt: new Date(`${on}T00:00:00Z`), title: "Contract award", materiality: "notable", url: "https://filings.example/1", details: {}, securityIds: [ids.get("FOL")!] }]);

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice-news@example.com");
  await createUser(client, BOB, "bob-news@example.com");
  const rows = await client.query<{ id: string; ticker: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency) select e.id, v.t, 'Made-up ' || v.t, 'stock', 'AUD' from exchanges e, (values ('FOL'), ('NOT')) v(t) where e.code = 'ASX' returning id, ticker`,
  );
  for (const r of rows.rows) ids.set(r.ticker, r.id);
  const lists = watchlistsRepository(db, ALICE);
  await lists.addItem({ watchlistId: (await lists.createWatchlist({ name: "Ideas" })).id, securityId: ids.get("FOL")! });
  await readByOrion("2027-01-10", "ff-1");
}, 60_000);

describe("company news Claude finds while the announcement feed is stopped (D-164)", () => {
  it("lists followed ASX companies from the day the feed stopped, and nothing while it runs", async () => {
    expect(await call("list_news_to_find")).toMatchObject({ ok: true, result: { from: "2027-01-10", companies: [{ security: "ASX:FOL", held: false, found: [] }] } });
    expect(await call("list_news_to_find", {}, new Date("2027-01-11T01:00:00Z"))).toMatchObject({ result: { companies: [] } });
  });

  it("refuses unread sites, companies not followed and days Orion has read, saving nothing", async () => {
    for (const wrong of [{ url: "https://www.asx.com.au/x.pdf" }, { security: "ASX:NOT" }, { announcedOn: "2027-01-05" }, { announcedOn: "2027-01-25" }, { url: "http://followed.example" }]) expect(await call("save_company_news", { news: [item, { ...item, ...wrong }] })).toMatchObject({ ok: false });
    expect((await eventsRepository(db, ALICE).between(plainDate("2027-01-11"), plainDate("2027-01-20"))).length).toBe(0);
  });

  it("records it once as ollie's own entry found by Claude, unseen by others and open to deletion", async () => {
    expect(await call("save_company_news", { news: [item, { ...item, title: "Takeover offer for Made-up Followed", category: "takeover" }] })).toMatchObject({ ok: true, result: { saved: 2, alreadyRecorded: 0 } });
    expect(await call("save_company_news", { news: [{ ...item, announcedOn: "2027-01-19", title: "MADE-UP FOLLOWED wins a five year contract" }] })).toMatchObject({ result: { saved: 0, alreadyRecorded: 1 } });
    const mine = await eventsRepository(db, ALICE).between(plainDate("2027-01-11"), plainDate("2027-01-20"));
    expect(mine.map((e) => [e.category, e.materiality]).sort()).toEqual([["other", "notable"], ["takeover", "material"]]);
    expect(mine[0]).toMatchObject({ manual: true, details: { via: "claude" }, sourceDescription: "Made-up Followed, found on the web by Claude on 2027-01-20" });
    expect(await call("list_news_to_find")).toMatchObject({ result: { companies: [{ found: expect.arrayContaining([{ on: "2027-01-18", title: item.title }]) }] } });
    expect(await eventsRepository(db, BOB).between(plainDate("2027-01-11"), plainDate("2027-01-20"))).toEqual([]);
  });

  it("gives way to the announcement itself once Orion reads it", async () => {
    await readByOrion("2027-01-18", "ff-2");
    const shown = withoutRepeats(await eventsRepository(db, ALICE).between(plainDate("2027-01-11"), plainDate("2027-01-20")));
    expect(shown.map((e) => [e.category, e.source]).sort()).toEqual([["other", "financial-filings"], ["takeover", "manual"]]);
    const takeover = shown.find((e) => e.category === "takeover")!;
    expect(await eventsRepository(db, ALICE).deleteManual(takeover.id)).toBe(true);
  });
});
