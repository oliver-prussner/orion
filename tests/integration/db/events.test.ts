import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { automationRunDeps, runAutomation } from "@/core/automations";
import { automationsRepository } from "@/core/db/repositories/automations";
import { EventError, eventsRepository, sharedEventsRepository, type ProviderEvent } from "@/core/db/repositories/events";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { relationshipsRepository } from "@/core/db/repositories/relationships";
import { journalRepository } from "@/core/db/repositories/journal";
import { licenceHolderId } from "@/core/db/repositories/users";
import { unmatchedSymbol } from "@/core/jobs/handlers/sync-asx-announcements";
import { plainDate } from "@/core/finance";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up securities, headlines and filing numbers only (issue #199, ported from draft PR 178).
const ALICE = "00000000-0000-4000-8000-0000000001e1";
const BOB = "00000000-0000-4000-8000-0000000001e2";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let aaa: string;
let bbb: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice-events@example.com");
  await createUser(client, BOB, "bob-events@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney')`);
  const secs = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select id, t, n, 'stock', 'AUD' from exchanges, (values ('AAA', 'Alpha Ltd'), ('BBB', 'Beta Ltd')) v(t, n)
     where code = 'TST' order by t returning id`,
  );
  [aaa, bbb] = secs.rows.map((r) => r.id) as [string, string];
});

const repo = (user = ALICE) => eventsRepository(db, user);
const typed = (securityId: string, occurredOn: string, title: string, material = false, category: "guidance" | "governance" = "guidance") => ({
  securityIds: [securityId],
  kind: "announcement" as const,
  occurredOn: plainDate(occurredOn),
  title,
  category,
  materiality: material ? ("material" as const) : ("notable" as const),
  sourceDescription: "Exchange announcements page",
});
const filing = (externalId: string, occurredOn: string, title = "8-K: current report", securityId = bbb): ProviderEvent => ({
  externalId,
  kind: "filing",
  category: "other",
  occurredOn: plainDate(occurredOn),
  publishedAt: null,
  title,
  materiality: "notable",
  url: "https://example.com/filing",
  details: { form: "8-K" },
  securityIds: [securityId],
});

describe("event store", () => {
  it("records typed events with their securities and audit entries, and deletes only typed ones", async () => {
    const e = await repo().addManual({ ...typed(aaa, "2027-01-10", "Trading update", true), url: "https://example.com/a" });
    expect(e).toMatchObject({ manual: true, source: "manual", materiality: "material", kind: "announcement" });
    expect(e.securities.map((s) => s.ticker)).toEqual(["AAA"]);
    expect(await repo().deleteManual(e.id)).toBe(true);
    const audit = await client.query<{ action: string }>(`select action from audit_log where entity_type = 'events' and entity_id = $1`, [e.id]);
    expect(audit.rows.map((r) => r.action).sort()).toEqual(["create", "delete"]);
    await expect(repo().addManual({ ...typed(aaa, "2027-01-10", "x"), sourceDescription: " " })).rejects.toThrow(EventError);
    await expect(repo().addManual({ ...typed(aaa, "2027-01-10", "x"), url: "http://example.com" })).rejects.toThrow(/https/);
    await expect(repo().addManual({ ...typed(aaa, "2027-01-10", "x"), securityIds: [] })).rejects.toThrow(/at least one/);
  });

  it("shows personal-use provider events to the licence holder only (D-053)", async () => {
    // Alice is the first account, so the personal-use FinancialFilings key is hers.
    expect(await licenceHolderId(db)).toBe(ALICE);
    await sharedEventsRepository(db).record("financial-filings", [{ ...filing("ff-1", "2027-03-01", "Quarterly activities report", aaa), kind: "announcement" }]);
    await sharedEventsRepository(db).record("sec-edgar", [filing("0000000000-27-000301", "2027-03-01")]);
    const titles = async (user: string) => (await repo(user).between(plainDate("2027-03-01"), plainDate("2027-03-01"))).map((e) => `${e.source} ${e.title}`).sort();
    expect(await titles(ALICE)).toEqual(["financial-filings Quarterly activities report", "sec-edgar 8-K: current report"]);
    expect(await titles(BOB)).toEqual(["sec-edgar 8-K: current report"]);
    const ff = (await repo(ALICE).between(plainDate("2027-03-01"), plainDate("2027-03-01"))).find((e) => e.source === "financial-filings")!;
    expect(await repo(BOB).get(ff.id)).toBeNull();
    expect((await repo(ALICE).get(ff.id))?.title).toBe("Quarterly activities report");
  });

  it("stores each provider event once, readable by every user, and not deletable by a user", async () => {
    expect(await sharedEventsRepository(db).record("sec-edgar", [filing("0000000000-27-000001", "2027-02-01"), filing("0000000000-27-000002", "2027-02-02")])).toBe(2);
    expect(await sharedEventsRepository(db).record("sec-edgar", [filing("0000000000-27-000002", "2027-02-02")])).toBe(0);
    const forBob = await repo(BOB).between(plainDate("2027-02-01"), plainDate("2027-02-28"));
    expect(forBob.map((e) => [e.manual, e.securities[0]!.ticker, e.details.form])).toEqual([
      [false, "BBB", "8-K"],
      [false, "BBB", "8-K"],
    ]);
    expect(await repo(BOB).deleteManual(forBob[0]!.id)).toBe(false);
    await expect(sharedEventsRepository(db).record("manual", [filing("x", "2027-02-03")])).rejects.toThrow(EventError);
  });

  it("shows a user their own typed entries and public events, never another user's", async () => {
    await repo(BOB).addManual(typed(aaa, "2027-02-05", "Bob's note"));
    await repo().addManual(typed(aaa, "2027-02-06", "Alice's note"));
    const list = await repo().between(plainDate("2027-02-01"), plainDate("2027-02-28"));
    expect(list.map((e) => e.title)).toEqual(["Alice's note", "8-K: current report", "8-K: current report"]);
    expect((await repo().between(plainDate("2027-02-01"), plainDate("2027-02-28"), [aaa])).map((e) => e.title)).toEqual(["Alice's note"]);
    const seen = await asUser(client, ALICE, (tx) => tx.query<{ title: string }>("select title from events where occurred_on between '2027-02-01' and '2027-02-28' order by title"));
    expect(seen.rows.map((r) => r.title)).toEqual(["8-K: current report", "8-K: current report", "Alice's note"]);
    const links = await asUser(client, ALICE, (tx) => tx.query("select 1 from event_links l join events e on e.id = l.event_id where e.title = $1", ["Bob's note"]));
    expect(links.rows).toEqual([]);
    await expect(
      asUser(client, ALICE, (tx) => tx.query(`insert into events (kind, occurred_on, title, source, external_id) values ('filing', '2027-02-07', 'Fake filing', 'sec-edgar', 'fake')`)),
    ).rejects.toThrow();
  });

  it("keeps provider events as a permanent record: no updates, no deletes (review W9)", async () => {
    await sharedEventsRepository(db).record("sec-edgar", [filing("0000000000-26-000777", "2026-04-01")]);
    await expect(client.query(`update events set title = 'Changed' where external_id = '0000000000-26-000777'`)).rejects.toThrow(/permanent record/);
    await expect(client.query(`delete from events where external_id = '0000000000-26-000777'`)).rejects.toThrow(/permanent record/);
    await expect(client.query(`delete from event_links where event_id = (select id from events where external_id = '0000000000-26-000777')`)).rejects.toThrow(/permanent record/);
  });

  it("links events to the user's own entities, and reads events by entity (issue #253)", async () => {
    const theme = await relationshipsRepository(db, ALICE).ensureEntity({ kind: "theme", name: "Lithium supply" });
    const bobs = await relationshipsRepository(db, BOB).ensureEntity({ kind: "theme", name: "Bob's theme" });
    await sharedEventsRepository(db).record("sec-edgar", [filing("entity-1", "2026-12-02")]);
    const shared = (await repo().between(plainDate("2026-12-02"), plainDate("2026-12-02"))).find((e) => e.title === "8-K: current report")!;
    expect(await repo().linkEntity(shared.id, theme.id)).toBe(true);
    expect(await repo().linkEntity(shared.id, theme.id)).toBe(true); // repeat: no second row
    expect(await repo().linkEntity(shared.id, bobs.id)).toBe(false); // not Alice's entity
    expect((await repo().forEntity(theme.id, plainDate("2026-12-01"), plainDate("2026-12-31"))).map((e) => e.id)).toEqual([shared.id]);
    expect(await repo(BOB).forEntity(theme.id, plainDate("2026-12-01"), plainDate("2026-12-31"))).toEqual([]);
    const links = await client.query<{ n: number }>("select count(*)::int as n from event_links where entity_id = $1", [theme.id]);
    expect(links.rows[0]!.n).toBe(1);
    // An entity link names one target and is always owned; another user's entity is refused by the database too.
    await expect(client.query("insert into event_links (event_id, user_id, entity_id) values ($1, $2, $3)", [shared.id, ALICE, bobs.id])).rejects.toThrow(/same user/);
    await expect(client.query("insert into event_links (event_id, user_id) values ($1, $2)", [shared.id, ALICE])).rejects.toThrow(/event_links_one_target/);
    // The entity link does not change the event's securities.
    expect((await repo().get(shared.id))!.securities.map((s) => s.id)).toEqual([bbb]);
  });

  it("stores events Orion makes from ollie's alert emails as owned, audited as the system (issue #250)", async () => {
    const e = await repo().addOwned(
      { securityIds: [aaa], kind: "announcement", category: "results", occurredOn: plainDate("2026-11-03"), title: "AAA: results", materiality: "material", sourceDescription: "CommSec alert email, 2026-11-03.", url: null },
      { actor: "system", publishedAt: new Date("2026-11-02T22:00:00Z"), details: { via: "email" } },
    );
    expect(e).toMatchObject({ manual: true, details: { via: "email" } });
    expect(e.publishedAt?.toISOString()).toBe("2026-11-02T22:00:00.000Z");
    expect(await repo(BOB).get(e.id)).toBeNull();
    const audit = await client.query<{ actor: string }>("select actor from audit_log where entity_type = 'events' and entity_id = $1", [e.id]);
    expect(audit.rows).toEqual([{ actor: "system" }]);
  });

  it("stores market-wide releases without a security and shows them with any security filter", async () => {
    const shared = sharedEventsRepository(db);
    await shared.record("rba-cash-rate", [{ ...filing("cash-rate:2026-06-03", "2026-06-03", "RBA cash rate target cut"), kind: "macro_release", securityIds: [] }]);
    const found = await repo().between(plainDate("2026-06-01"), plainDate("2026-06-30"), [aaa]);
    expect(found.map((e) => [e.title, e.securities.length])).toEqual([["RBA cash rate target cut", 0]]);
    await expect(shared.record("sec-edgar", [{ ...filing("unlinked", "2026-06-03"), securityIds: [] }])).rejects.toThrow(EventError);
  });

  it("finds the newest short position recorded for each security", async () => {
    const short = (day: string, securityId: string, percent: string): ProviderEvent => ({
      ...filing(`${day}:${securityId}`, day, `Short position ${percent}%`, securityId),
      kind: "short_position",
      category: "ownership",
      details: { percent },
    });
    const shared = sharedEventsRepository(db);
    await shared.record("asic-short-selling", [short("2026-05-01", aaa, "2.0"), short("2026-05-08", aaa, "3.5"), short("2026-05-02", bbb, "7.1")]);
    const latest = await shared.latestBySecurity("asic-short-selling", "short_position", [aaa, bbb]);
    expect(latest.get(aaa)).toEqual({ occurredOn: "2026-05-08", details: { percent: "3.5" } });
    expect(latest.get(bbb)?.details).toEqual({ percent: "7.1" });
    expect((await shared.latestBySecurity("sec-edgar", "short_position", [aaa])).size).toBe(0);
  });

  it("lists provider announcements by type code since a day, and maps company ids both ways (D-048)", async () => {
    const ann = (id: string, day: string, typeCode: string, securityId: string): ProviderEvent => ({
      ...filing(`ff-${id}`, day, `Made-up ${typeCode}`, securityId),
      kind: typeCode === "DIRS" ? "insider_trade" : "announcement",
      category: "ownership",
      details: { typeCode },
    });
    const shared = sharedEventsRepository(db);
    await shared.record("financial-filings", [ann("1", "2026-11-01", "DIRS", aaa), ann("2", "2026-12-10", "DIRS", aaa), ann("3", "2026-12-11", "MRQ", bbb), ann("4", "2026-12-12", "ER", bbb)]);
    expect(await shared.announcementsByType("financial-filings", ["DIRS", "MRQ", "TAR"], plainDate("2026-11-15"))).toEqual([
      { securityId: bbb, typeCode: "MRQ", occurredOn: "2026-12-11" },
      { securityId: aaa, typeCode: "DIRS", occurredOn: "2026-12-10" },
    ]);
    const statements = financialStatementsRepository(db);
    await statements.recordSymbol(aaa, "financial-filings", "9001", plainDate("2026-12-10"));
    expect(await statements.securitiesBySymbol("financial-filings", ["9001", "9002"])).toEqual(new Map([["9001", aaa]]));
    expect(await statements.symbolsFor("financial-filings", [aaa, bbb])).toEqual(new Map([[aaa, "9001"]]));
    // Two funds the provider doesn't cover, found on the same day, are both remembered.
    await statements.recordSymbol(aaa, "uncovered-test", unmatchedSymbol("AAA"), plainDate("2026-12-10"));
    await statements.recordSymbol(bbb, "uncovered-test", unmatchedSymbol("BBB"), plainDate("2026-12-10"));
    expect(await statements.symbolsFor("uncovered-test", [aaa, bbb])).toEqual(new Map([[aaa, "unmatched:AAA"], [bbb, "unmatched:BBB"]]));
  });
});

describe("event alerts", () => {
  it("alerts once per event in the window, rated by triage", async () => {
    await repo().addManual(typed(aaa, "2027-03-09", "Capital raising", true));
    await repo().addManual(typed(aaa, "2027-03-01", "Too old"));
    await sharedEventsRepository(db).record("sec-edgar", [filing("0000000000-27-000010", "2027-03-10", "10-K: annual report")]);
    // A thesis pillar on AAA whose kill criteria the raising touches (issue #201).
    await journalRepository(db, ALICE).addThesis({
      securityId: aaa,
      statement: "Made-up thesis",
      wouldChangeMyMind: "A dilutive raise",
      pillars: [{ title: "Funded to first production", killCriteria: "A deeply discounted capital raising", indicators: [] }],
    });
    const automations = automationsRepository(db, ALICE);
    const a = await automations.create({ name: "News", kind: "events", config: { lookbackDays: 3, materialOnly: false }, schedule: "daily", minMateriality: "notable" });

    let out = await runAutomation(automationRunDeps(db, ALICE), a, { trigger: "manual", runDate: plainDate("2027-03-10") });
    // The 10-K is on a company ollie neither holds nor watches: rated info, below the automation's minimum.
    expect(out).toMatchObject({ status: "succeeded", alertsRaised: 1 });
    const alerts = (await automations.listAlerts()).filter((x) => x.automationId === a.id);
    expect(alerts.map((x) => [x.title, x.materiality])).toEqual([["AAA: Capital raising", "material"]]);
    const raising = alerts[0]!;
    expect(raising.reason).toContain("Announcement on 2027-03-09, rated material.");
    expect(raising.reason).toContain("It may touch a kill criterion: Funded to first production.");
    expect(raising.reason).toContain("Source: typed in from Exchange announcements page.");
    expect((raising.figures as { pillars: unknown[] }).pillars).toEqual([
      { securityId: aaa, pillar: "Funded to first production", killCriteria: true, why: 'Mentions "capital", "raising", from this pillar\'s kill criteria.' },
    ]);
    expect((await automations.listRuns(a.id))[0]!.summary).toBe("2 events in the last 3 days, 1 new alert.");

    out = await runAutomation(automationRunDeps(db, ALICE), a, { trigger: "manual", runDate: plainDate("2027-03-11") });
    expect(out).toMatchObject({ alertsRaised: 0 });
  });

  it("can be limited to material events on one security", async () => {
    await repo().addManual(typed(bbb, "2027-04-01", "Board change", false, "governance"));
    await repo().addManual(typed(bbb, "2027-04-01", "Earnings upgrade", true));
    const a = await automationsRepository(db, ALICE).create({
      name: "BBB material",
      kind: "events",
      securityId: bbb,
      config: { lookbackDays: 1, materialOnly: true },
      schedule: "daily",
      minMateriality: "notable",
    });
    const out = await runAutomation(automationRunDeps(db, ALICE), a, { trigger: "manual", runDate: plainDate("2027-04-01") });
    expect(out).toMatchObject({ alertsRaised: 1 });
    expect((await automationsRepository(db, ALICE).listRuns(a.id))[0]!.summary).toBe("2 events in the last 1 day, 1 new alert.");
  });
});
