import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { eventsRepository } from "@/core/db/repositories/events";
import { newsChecksRepository } from "@/core/db/repositories/news-checks";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { addDays, dateInTimeZone } from "@/core/finance";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const TODAY = dateInTimeZone(new Date(), "Australia/Sydney");
const NEWS_DAY = addDays(TODAY, -5);
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const ids = new Map<string, string>();

const call = (userId: string, name: string, input: unknown = {}) =>
  runTool(ORION_TOOLS.find((t) => t.name === name)!, { db, userId, origin: "https://orion.example", now: new Date() } as Parameters<typeof runTool>[1], input);
const queue = async () => ((await call(ALICE, "list_research_to_refresh")) as { result: { items: { code: string; triggers: { kind: string }[] }[] } }).result.items;
const NOTE = "The purchase costs A$1m, about 0.2% of the company, so the valuation does not move.";
const SOURCE = "https://example.com/news";

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const rows = await client.query<{ id: string; ticker: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency) select e.id, v.t, 'Made-up ' || v.t, 'stock', 'AUD' from exchanges e, (values ('SML'), ('RES'), ('QUI')) v(t) where e.code = 'ASX' returning id, ticker`,
  );
  for (const r of rows.rows) ids.set(r.ticker, r.id);
  const lists = watchlistsRepository(db, ALICE);
  const list = await lists.createWatchlist({ name: "Ideas" });
  for (const id of ids.values()) {
    await lists.addItem({ watchlistId: list.id, securityId: id });
    await valuationsRepository(db, ALICE).saveVersion({ securityId: id, asOf: addDays(TODAY, -30), inputs: exampleValuationInputs, dataSnapshot: {} });
  }
  const add = (ticker: string, category: "takeover" | "results", occurredOn: typeof TODAY) =>
    eventsRepository(db, ALICE).addManual({ securityIds: [ids.get(ticker)!], kind: "announcement", category, occurredOn, title: `${ticker} ${category}`, materiality: "material", sourceDescription: "Made-up announcement" });
  await add("SML", "takeover", NEWS_DAY);
  await add("RES", "results", NEWS_DAY);
});

describe("news checks (D-068)", () => {
  it("only takes a note for news on the queue, never for results", async () => {
    expect((await queue()).map((i) => i.code).sort()).toEqual(["RES", "SML"]);
    expect(await call(ALICE, "save_news_check", { security: "QUI", note: NOTE, sourceUrl: SOURCE })).toMatchObject({ ok: false });
    expect(await call(ALICE, "save_news_check", { security: "RES", note: NOTE, sourceUrl: SOURCE })).toMatchObject({ ok: false });
    expect(await call(ALICE, "save_news_check", { security: "SML", note: NOTE, sourceUrl: "http://example.com" })).toMatchObject({ ok: false });
    expect(await newsChecksRepository(db, ALICE).pending()).toEqual([]);
  });

  it("changes nothing until ollie agrees, and a newer note replaces a waiting one", async () => {
    expect(await call(ALICE, "save_news_check", { security: "SML", note: `First. ${NOTE}`, sourceUrl: SOURCE })).toMatchObject({ ok: true, result: { saved: "draft", replacedWaitingNote: false } });
    expect(await call(ALICE, "save_news_check", { security: "SML", note: NOTE, sourceUrl: SOURCE })).toMatchObject({ ok: true, result: { replacedWaitingNote: true, covers: [{ on: NEWS_DAY, text: "SML takeover" }] } });
    expect(await newsChecksRepository(db, ALICE).pending()).toMatchObject([{ note: NOTE, coversThrough: NEWS_DAY }]);
    expect((await queue()).map((i) => i.code)).toContain("SML");
  });

  it("never reads or decides another user's checks", async () => {
    const [mine] = await newsChecksRepository(db, ALICE).pending();
    const bob = newsChecksRepository(db, BOB);
    expect(await bob.pending()).toEqual([]);
    expect(await bob.decide(mine!.id, "agreed")).toBe(false);
    expect(await bob.agreedThrough([...ids.values()])).toEqual(new Map());
  });

  it("clears the company once agreed, until something newer happens", async () => {
    const repo = newsChecksRepository(db, ALICE);
    const [waiting] = await repo.pending();
    expect(await repo.decide(waiting!.id, "agreed")).toBe(true);
    expect(await repo.decide(waiting!.id, "dismissed")).toBe(false);
    expect((await queue()).map((i) => i.code)).toEqual(["RES"]);
    const audit = await client.query("select action from audit_log where entity_type = 'news_checks'");
    expect(audit.rows).toHaveLength(4);
    await eventsRepository(db, ALICE).addManual({ securityIds: [ids.get("SML")!], kind: "announcement", category: "takeover", occurredOn: addDays(TODAY, -2), title: "SML bigger takeover", materiality: "material", sourceDescription: "Made-up announcement" });
    expect((await queue()).find((i) => i.code === "SML")!.triggers).toHaveLength(1);
  });
});
