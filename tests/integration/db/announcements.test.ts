import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { automationRunDeps, runAutomation } from "@/core/automations";
import { AnnouncementError, announcementsRepository, filingsRepository, type ProviderFiling } from "@/core/db/repositories/announcements";
import { automationsRepository } from "@/core/db/repositories/automations";
import { plainDate } from "@/core/finance";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up securities, headlines and filing numbers only.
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

const repo = (user = ALICE) => announcementsRepository(db, user);
const typed = (securityId: string, publishedDate: string, headline: string, priceSensitive = false) => ({
  securityId,
  publishedDate: plainDate(publishedDate),
  headline,
  category: "guidance" as const,
  priceSensitive,
  sourceDescription: "Exchange announcements page",
});
const filing = (externalId: string, publishedDate: string, headline = "Current report"): ProviderFiling => ({
  externalId,
  publishedDate: plainDate(publishedDate),
  headline,
  category: "other",
  priceSensitive: false,
  formType: "8-K",
  url: "https://example.com/filing",
  acceptedAt: null,
});

describe("announcements store", () => {
  it("records typed announcements with audit entries and deletes only typed ones", async () => {
    const a = await repo().addManual({ ...typed(aaa, "2027-01-10", "Trading update", true), url: "https://example.com/a" });
    expect(a).toMatchObject({ ticker: "AAA", manual: true, source: "manual", priceSensitive: true });
    expect(await repo().deleteManual(a.id)).toBe(true);
    const audit = await client.query<{ action: string }>(`select action from audit_log where entity_type = 'announcements' and entity_id = $1`, [a.id]);
    expect(audit.rows.map((r) => r.action).sort()).toEqual(["create", "delete"]);
    await expect(repo().addManual({ ...typed(aaa, "2027-01-10", "x"), sourceDescription: " " })).rejects.toThrow(AnnouncementError);
    await expect(repo().addManual({ ...typed(aaa, "2027-01-10", "x"), url: "http://example.com" })).rejects.toThrow(/https/);
  });

  it("stores each provider filing once, readable by every user, and cannot be deleted by a user", async () => {
    expect(await filingsRepository(db).record(bbb, "sec-edgar", [filing("0000000000-27-000001", "2027-02-01"), filing("0000000000-27-000002", "2027-02-02")])).toBe(2);
    expect(await filingsRepository(db).record(bbb, "sec-edgar", [filing("0000000000-27-000002", "2027-02-02")])).toBe(0);
    const forBob = await repo(BOB).between(plainDate("2027-02-01"), plainDate("2027-02-28"));
    expect(forBob.map((a) => a.manual)).toEqual([false, false]);
    expect(await repo(BOB).deleteManual(forBob[0]!.id)).toBe(false);
    await expect(filingsRepository(db).record(bbb, "manual", [filing("x", "2027-02-03")])).rejects.toThrow(AnnouncementError);
  });

  it("shows a user their own typed entries and public filings, never another user's entries", async () => {
    await repo(BOB).addManual(typed(aaa, "2027-02-05", "Bob's note"));
    await repo().addManual(typed(aaa, "2027-02-06", "Alice's note"));
    const list = await repo().between(plainDate("2027-02-01"), plainDate("2027-02-28"));
    expect(list.map((a) => a.headline)).toEqual(["Alice's note", "Current report", "Current report"]);
    expect((await repo().between(plainDate("2027-02-01"), plainDate("2027-02-28"), [aaa])).map((a) => a.headline)).toEqual(["Alice's note"]);
    const seen = await asUser(client, ALICE, (tx) => tx.query<{ headline: string }>("select headline from announcements where published_date between '2027-02-01' and '2027-02-28' order by headline"));
    expect(seen.rows.map((r) => r.headline)).toEqual(["Alice's note", "Current report", "Current report"]);
    await expect(
      asUser(client, ALICE, (tx) => tx.query(`insert into announcements (security_id, published_date, headline, category, source, external_id) values ($1, '2027-02-07', 'Fake filing', 'other', 'sec-edgar', 'fake')`, [aaa])),
    ).rejects.toThrow();
  });
});

describe("announcement alerts", () => {
  it("alerts once per announcement in the window, material when price sensitive", async () => {
    await repo().addManual(typed(aaa, "2027-03-09", "Capital raising", true));
    await repo().addManual(typed(aaa, "2027-03-01", "Too old"));
    await filingsRepository(db).record(bbb, "sec-edgar", [filing("0000000000-27-000010", "2027-03-10", "Annual report")]);
    const automations = automationsRepository(db, ALICE);
    const a = await automations.create({ name: "News", kind: "announcements", config: { lookbackDays: 3, priceSensitiveOnly: false }, schedule: "daily", minMateriality: "notable" });

    let out = await runAutomation(automationRunDeps(db, ALICE), a, { trigger: "manual", runDate: plainDate("2027-03-10") });
    expect(out).toMatchObject({ status: "succeeded", alertsRaised: 2 });
    const alerts = (await automations.listAlerts()).filter((x) => x.automationId === a.id);
    expect(alerts.map((x) => [x.title, x.materiality]).sort()).toEqual([
      ["AAA: Capital raising", "material"],
      ["BBB: Annual report", "notable"],
    ]);
    expect(alerts.find((x) => x.title === "AAA: Capital raising")!.reason).toBe("Guidance (price sensitive) released 2027-03-09. Source: typed in from Exchange announcements page.");
    expect((await automations.listRuns(a.id))[0]!.summary).toBe("2 announcements in the last 3 days, 2 new alerts.");

    out = await runAutomation(automationRunDeps(db, ALICE), a, { trigger: "manual", runDate: plainDate("2027-03-11") });
    expect(out).toMatchObject({ alertsRaised: 0 });
  });

  it("can be limited to price-sensitive announcements on one security", async () => {
    await repo().addManual(typed(bbb, "2027-04-01", "Board change"));
    await repo().addManual(typed(bbb, "2027-04-01", "Earnings upgrade", true));
    const a = await automationsRepository(db, ALICE).create({
      name: "BBB price sensitive",
      kind: "announcements",
      securityId: bbb,
      config: { lookbackDays: 1, priceSensitiveOnly: true },
      schedule: "daily",
      minMateriality: "notable",
    });
    const out = await runAutomation(automationRunDeps(db, ALICE), a, { trigger: "manual", runDate: plainDate("2027-04-01") });
    expect(out).toMatchObject({ alertsRaised: 1 });
    expect((await automationsRepository(db, ALICE).listRuns(a.id))[0]!.summary).toBe("1 price-sensitive announcement in the last 1 day, 1 new alert.");
  });
});
