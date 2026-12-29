import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { firstLooksRepository } from "@/core/db/repositories/first-looks";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { universeRepository } from "@/core/db/repositories/universe";
import { plainDate } from "@/core/finance";
import { loadNewCompanies } from "@/core/research/new-companies-load";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies.
const ALICE = "00000000-0000-4000-8000-0000000f3c01";
const BOB = "00000000-0000-4000-8000-0000000f3c02";
const NOW = new Date("2027-01-10T01:00:00Z");
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

const call = (name: string, input: unknown, now = NOW, userId = ALICE) => runTool(ORION_TOOLS.find((t) => t.name === name)!, { db, userId, origin: "https://orion.example", now }, input);
const look = { security: "NASDAQ:LOOK", name: "Look Example Inc", lookedOn: "2027-01-09", price: "10", priceDate: "2027-01-08", bear: "4", base: "9", bull: "15", verdict: "set_aside", reason: "Made-up: sales are flat and the price needs growth.", lookAgainBelow: "6.5" };

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice-looks@example.com");
  await createUser(client, BOB, "bob-looks@example.com");
}, 60_000);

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

  it("opens empty on a database without the table yet", async () => {
    await client.query("drop table first_looks");
    expect(await firstLooksRepository(db, ALICE).all()).toEqual([]);
  });
});
