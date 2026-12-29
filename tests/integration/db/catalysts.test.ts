import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { automationRunDeps, runAutomation } from "@/core/automations";
import { automationsRepository } from "@/core/db/repositories/automations";
import { CatalystError, catalystsRepository } from "@/core/db/repositories/catalysts";
import { eventsRepository } from "@/core/db/repositories/events";
import { journalRepository } from "@/core/db/repositories/journal";
import { loadCalendar } from "@/core/catalysts/load";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { plainDate } from "@/core/finance";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up securities and dates only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let aaa: string;
let bbb: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney')`);
  const secs = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select id, t, n, 'stock', 'AUD' from exchanges, (values ('AAA', 'Alpha Ltd'), ('BBB', 'Beta Ltd')) v(t, n)
     where code = 'TST' order by t returning id`,
  );
  [aaa, bbb] = secs.rows.map((r) => r.id) as [string, string];
});

const calendar = (user = ALICE) => catalystsRepository(db, user);
const event = (securityId: string, eventDate: string, title = "Half-year results") => ({
  securityId,
  kind: "results" as const,
  eventDate: plainDate(eventDate),
  confirmed: true,
  title,
  sourceDescription: "Company announcement",
});

describe("catalyst calendar", () => {
  it("adds, updates and deletes events with an audit entry for each change", async () => {
    const e = await calendar().add({ ...event(aaa, "2027-02-18"), sourceUrl: "https://example.com/a" });
    expect(e).toMatchObject({ ticker: "AAA", securityName: "Alpha Ltd", exchangeCode: "TST", eventDate: "2027-02-18", sourceUrl: "https://example.com/a" });
    const moved = await calendar().update(e.id, { ...event(aaa, "2027-02-20"), confirmed: false });
    expect(moved).toMatchObject({ eventDate: "2027-02-20", confirmed: false, sourceUrl: null });
    expect(await calendar().delete(e.id)).toBe(true);
    expect(await calendar().get(e.id)).toBeNull();
    const audit = await client.query<{ action: string }>(`select action from audit_log where entity_type = 'catalyst_events' and entity_id = $1 order by created_at, action`, [e.id]);
    expect(audit.rows.map((r) => r.action).sort()).toEqual(["create", "delete", "update"]);
  });

  it("requires a source and an https link", async () => {
    await expect(calendar().add({ ...event(aaa, "2027-03-01"), sourceDescription: " " })).rejects.toThrow(CatalystError);
    await expect(calendar().add({ ...event(aaa, "2027-03-01"), sourceUrl: "http://example.com" })).rejects.toThrow(/https/);
  });

  it("lists events in a date range, soonest first, and only the user's own", async () => {
    await calendar().add(event(bbb, "2027-04-02", "AGM"));
    await calendar().add(event(aaa, "2027-04-01", "Investor day"));
    await calendar(BOB).add(event(aaa, "2027-04-01", "Bob's event"));
    const list = await calendar().between(plainDate("2027-04-01"), plainDate("2027-04-30"));
    expect(list.map((e) => e.title)).toEqual(["Investor day", "AGM"]);
    expect((await calendar().between(plainDate("2027-04-01"), plainDate("2027-04-30"), [bbb])).map((e) => e.ticker)).toEqual(["BBB"]);
    expect(await calendar().between(plainDate("2027-04-01"), plainDate("2027-04-30"), [])).toEqual([]);
    const seen = await asUser(client, BOB, (tx) => tx.query<{ title: string }>("select title from catalyst_events"));
    expect(seen.rows.map((r) => r.title)).toEqual(["Bob's event"]);
  });
});

describe("catalyst reminders", () => {
  it("raises one alert per event in the window, none on a repeat run, and again when the date moves", async () => {
    const e = await calendar().add(event(aaa, "2027-06-10", "Full-year results"));
    await calendar().add(event(bbb, "2027-06-30", "Too far away"));
    const repo = automationsRepository(db, ALICE);
    const a = await repo.create({ name: "Results week", kind: "catalyst_reminder", config: { daysBefore: 7 }, schedule: "daily", minMateriality: "notable" });

    let out = await runAutomation(automationRunDeps(db, ALICE), a, { trigger: "manual", runDate: plainDate("2027-06-05") });
    expect(out).toMatchObject({ status: "succeeded", alertsRaised: 1 });
    const alert = (await repo.listAlerts()).find((x) => x.automationId === a.id)!;
    expect(alert).toMatchObject({
      title: "AAA: Full-year results in 5 days",
      materiality: "notable",
      securityId: aaa,
      reason: "Full-year results on 2027-06-10 (confirmed). Source: Company announcement.",
    });
    expect((await repo.listRuns(a.id))[0]!.summary).toBe("1 event in the next 7 days.");

    out = await runAutomation(automationRunDeps(db, ALICE), a, { trigger: "manual", runDate: plainDate("2027-06-06") });
    expect(out).toMatchObject({ alertsRaised: 0 });

    await calendar().update(e.id, event(aaa, "2027-06-11", "Full-year results"));
    out = await runAutomation(automationRunDeps(db, ALICE), a, { trigger: "manual", runDate: plainDate("2027-06-07") });
    expect(out).toMatchObject({ alertsRaised: 1 });
  });

  it("limits reminders to a watchlist when one is chosen", async () => {
    const list = await watchlistsRepository(db, ALICE).createWatchlist({ name: "Beta only" });
    await watchlistsRepository(db, ALICE).addItem({ watchlistId: list.id, securityId: bbb });
    await calendar().add(event(aaa, "2027-08-02", "Alpha AGM"));
    await calendar().add(event(bbb, "2027-08-03", "Beta AGM"));
    const a = await automationsRepository(db, ALICE).create({
      name: "Beta dates",
      kind: "catalyst_reminder",
      watchlistId: list.id,
      config: { daysBefore: 3 },
      schedule: "daily",
      minMateriality: "notable",
    });
    const out = await runAutomation(automationRunDeps(db, ALICE), a, { trigger: "manual", runDate: plainDate("2027-08-01") });
    expect(out).toMatchObject({ status: "succeeded", alertsRaised: 1 });
    const alerts = (await automationsRepository(db, ALICE).listAlerts()).filter((x) => x.automationId === a.id);
    expect(alerts.map((x) => x.title)).toEqual(["BBB: Beta AGM in 2 days"]);
  });

  it("adds expected reporting dates for a watched ASX company and market dates, with the pillars to watch (issue #115)", async () => {
    const secs = await client.query<{ id: string }>(
      `insert into securities (exchange_id, ticker, name, type, currency) select id, 'ZZQ', 'Zeta Made-up Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`,
    );
    const zzq = secs.rows[0]!.id;
    const list = await watchlistsRepository(db, ALICE).createWatchlist({ name: "Zeta" });
    await watchlistsRepository(db, ALICE).addItem({ watchlistId: list.id, securityId: zzq });
    await eventsRepository(db, ALICE).addManual({ securityIds: [zzq], kind: "announcement", category: "results", occurredOn: plainDate("2026-08-19"), title: "Appendix 4E and Annual Report", materiality: "material", sourceDescription: "ASX announcements page" });
    await journalRepository(db, ALICE).addThesis({
      securityId: zzq,
      statement: "Made-up thesis.",
      wouldChangeMyMind: "Made-up test.",
      pillars: [{ title: "Margins hold", killCriteria: "Gross margin below 30%", indicators: [{ key: "00000000-0000-4000-8000-000000000115", kind: "metric", label: "Gross margin", metric: "gross_margin", comparator: "at_least", threshold: "0.3" }] }],
    });

    const entries = await loadCalendar(db, ALICE, plainDate("2027-08-09"), plainDate("2027-08-09"), plainDate("2027-08-20"));
    expect(entries.map((e) => [e.ticker, e.kind, e.eventDate])).toEqual([
      [null, "rate_decision", "2027-08-10"],
      ["ZZQ", "results", "2027-08-18"],
    ]);
    expect(entries[1]).toMatchObject({ confirmed: false, watch: ["Margins hold: the new figures test Gross margin"] });

    const a = await automationsRepository(db, ALICE).create({ name: "Everything", kind: "catalyst_reminder", config: { daysBefore: 14 }, schedule: "daily", minMateriality: "notable" });
    const out = await runAutomation(automationRunDeps(db, ALICE), a, { trigger: "manual", runDate: plainDate("2027-08-09") });
    expect(out).toMatchObject({ status: "succeeded" });
    const raised = (await automationsRepository(db, ALICE).listAlerts()).filter((x) => x.automationId === a.id);
    const zeta = raised.find((x) => x.securityId === zzq)!;
    expect(zeta.title).toBe("ZZQ: Full-year results (Appendix 4E), period ended 30 June 2027 (expected) in 10 days");
    expect(zeta.reason).toContain("52 weeks after last year's (19 August 2026); due by 31 August 2027.");
    expect(zeta.reason).toContain("Watch: Margins hold: the new figures test Gross margin.");
    expect(raised.find((x) => x.title.startsWith("Market: RBA cash rate decision"))).toMatchObject({ securityId: null, materiality: "notable" });
  });
});
