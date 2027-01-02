import { eventsRepository } from "@/core/db/repositories/events";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { automationRunDeps, runAutomation, RUN_DUE_AUTOMATIONS_JOB, runDueAutomationsHandler } from "@/core/automations";
import { automationSchedulerRepository, automationsRepository } from "@/core/db/repositories/automations";
import { catalystsRepository } from "@/core/db/repositories/catalysts";
import { sharedEventsRepository } from "@/core/db/repositories/events";
import { jobsRepository } from "@/core/db/repositories/jobs";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { relationshipsRepository } from "@/core/db/repositories/relationships";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { createJobRunner } from "@/core/jobs";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { addDays, dateInTimeZone, plainDate } from "@/core/finance";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { createTestDatabase, createUser } from "./test-database";

// Made-up securities and prices only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let aaa: string;
let bbb: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney')`);
  const secs = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select id, t, n, 'stock', 'AUD' from exchanges, (values ('AAA', 'Alpha Ltd'), ('BBB', 'Beta Ltd')) v(t, n)
     where code = 'TST' order by t returning id`,
  );
  [aaa, bbb] = secs.rows.map((r) => r.id) as [string, string];
});

async function price(securityId: string, date: string, close: string) {
  await client.query(
    `insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) values ($1, $2, $3, 'AUD', 'test', 'personal', now())
     on conflict do nothing`,
    [securityId, date, close],
  );
}

const repo = () => automationsRepository(db, ALICE);
const deps = () => automationRunDeps(db, ALICE);

describe("running automations", () => {
  it("raises one alert when a threshold is first crossed, none while it stays crossed, and again after it clears", async () => {
    const a = await repo().create({
      name: "AAA above 10",
      kind: "price_threshold",
      securityId: aaa,
      config: { direction: "above", level: "10", currency: "AUD" },
      schedule: "daily",
      minMateriality: "notable",
    });
    await price(aaa, "2026-12-14", "9.50");
    let out = await runAutomation(deps(), a, { trigger: "schedule", runDate: plainDate("2026-12-14") });
    expect(out).toMatchObject({ status: "succeeded", alertsRaised: 0 });

    await price(aaa, "2026-12-15", "10.50");
    out = await runAutomation(deps(), a, { trigger: "schedule", runDate: plainDate("2026-12-15") });
    expect(out).toMatchObject({ status: "succeeded", alertsRaised: 1 });
    const [alert] = await repo().listAlerts();
    expect(alert).toMatchObject({
      title: "AAA closed above $10.00",
      materiality: "notable",
      securityId: aaa,
      reason: "Closed at $10.50 on 2026-12-15, above your level of $10.00 (5.0% above).",
      evidence: [{ date: "2026-12-15", close: "10.5", currency: "AUD", provider: "test" }],
    });

    await price(aaa, "2026-12-16", "10.80");
    out = await runAutomation(deps(), a, { trigger: "schedule", runDate: plainDate("2026-12-16") });
    expect(out).toMatchObject({ alertsRaised: 0 });
    expect(await runAutomation(deps(), a, { trigger: "schedule", runDate: plainDate("2026-12-16") })).toMatchObject({ status: "skipped" });

    await price(aaa, "2026-12-17", "9.90");
    await runAutomation(deps(), a, { trigger: "schedule", runDate: plainDate("2026-12-17") });
    await price(aaa, "2026-12-18", "10.10");
    out = await runAutomation(deps(), a, { trigger: "schedule", runDate: plainDate("2026-12-18") });
    expect(out).toMatchObject({ alertsRaised: 1 });

    const runs = await repo().listRuns(a.id);
    expect(runs[0]!.summary).toBe("Checked 1 security, 1 met the rule, 1 new alert.");
    expect(runs).toHaveLength(5);
  });

  it("checks every security on a watchlist and reports those without prices", async () => {
    const list = await watchlistsRepository(db, ALICE).createWatchlist({ name: "Movers" });
    await watchlistsRepository(db, ALICE).addItem({ watchlistId: list.id, securityId: aaa });
    await watchlistsRepository(db, ALICE).addItem({ watchlistId: list.id, securityId: bbb });
    const a = await repo().create({
      name: "Watchlist moves",
      kind: "price_move",
      watchlistId: list.id,
      config: { thresholdPercent: "5", lookbackDays: 1 },
      schedule: "weekdays",
      minMateriality: "material",
    });
    // AAA: 10.10 on 18 Dec (Fri) → 9.00 on 21 Dec (Mon) = -10.89%, material (>= 10%).
    await price(aaa, "2026-12-21", "9.00");
    const out = await runAutomation(deps(), a, { trigger: "manual", runDate: plainDate("2026-12-21") });
    expect(out).toMatchObject({ status: "succeeded", alertsRaised: 1 });
    const run = (await repo().listRuns(a.id))[0]!;
    expect(run.summary).toBe("Checked 2 securities, 1 met the rule, 1 new alert, 1 without enough data.");
    expect((run.results as Record<string, { status: string }>)[bbb]!.status).toBe("insufficient_data");
    const alert = (await repo().listAlerts()).find((x) => x.automationId === a.id)!;
    expect(alert).toMatchObject({ title: "AAA moved down more than 5%", materiality: "material" });
  });

  it("records a failed run with the reason instead of throwing", async () => {
    const a = await repo().create({ name: "Bad config", kind: "price_move", securityId: aaa, config: { thresholdPercent: "abc" }, schedule: "daily", minMateriality: "notable" });
    const out = await runAutomation(deps(), a, { trigger: "manual", runDate: plainDate("2026-12-21") });
    expect(out.status).toBe("failed");
    if (out.status === "failed") expect(out.run.error).toMatch(/plain number/);
  });

  it("the daily job runs only enabled automations due that day, once", async () => {
    const weekly = await repo().create({
      name: "Saturday check",
      kind: "price_threshold",
      securityId: aaa,
      config: { direction: "below", level: "100", currency: "AUD" },
      schedule: "weekly",
      weekday: 6,
      minMateriality: "notable",
    });
    const off = await repo().create({ name: "Disabled", kind: "price_threshold", securityId: aaa, config: { direction: "below", level: "100", currency: "AUD" }, schedule: "daily", minMateriality: "notable", enabled: false });
    const jobs = jobsRepository(db);
    const runner = createJobRunner({
      repo: jobs,
      handlers: {
        [RUN_DUE_AUTOMATIONS_JOB]: runDueAutomationsHandler({
          enabledAutomations: () => automationSchedulerRepository(db).enabledAutomations(),
          depsFor: (userId) => automationRunDeps(db, userId),
        }),
      },
      worker: "test",
      now: () => new Date(Date.now() + 1000),
    });
    // 26 Dec 2026 is a Saturday.
    await jobs.enqueue({ type: RUN_DUE_AUTOMATIONS_JOB, payload: { day: "2026-12-26" } });
    expect(await runner.runOnce()).toMatchObject({ status: "succeeded" });
    expect(await repo().listRuns(off.id)).toEqual([]);
    expect((await repo().listRuns(weekly.id)).map((r) => [r.trigger, r.runDate])).toEqual([["schedule", "2026-12-26"]]);

    await jobs.enqueue({ type: RUN_DUE_AUTOMATIONS_JOB, payload: { day: "2026-12-26" }, idempotencyKey: "again" });
    await runner.runOnce();
    expect(await repo().listRuns(weekly.id)).toHaveLength(1);
  });

  it("summarises an account: value, change since the previous close and biggest movers", async () => {
    const p = portfolioRepository(db, ALICE);
    const account = await p.createAccount({ name: "Summary test", baseCurrency: "AUD" });
    // 100 BBB bought 1 Dec for 500 + 10 brokerage; 100 AAA bought 1 Dec for 200 + 10.
    const trade = (securityId: string, amount: string, price: string) =>
      p.addTransaction({ accountId: account.id, type: "buy", tradeDate: "2026-12-01", securityId, quantity: "100", price, amount, fees: "10", currency: "AUD" });
    await trade(bbb, "500", "5");
    await trade(aaa, "200", "2");
    await price(bbb, "2026-12-28", "5.00");
    await price(bbb, "2026-12-29", "5.50");
    await price(aaa, "2026-12-28", "2.00");
    await price(aaa, "2026-12-29", "1.90");
    const a = await repo().create({ name: "Daily summary", kind: "portfolio_summary", accountId: account.id, config: {}, schedule: "weekdays", minMateriality: "info" });
    const out = await runAutomation(deps(), a, { trigger: "schedule", runDate: plainDate("2026-12-30") });
    expect(out).toMatchObject({ status: "succeeded", alertsRaised: 1 });
    // 28 Dec: 500 + 200 = 700. 29 Dec: 550 + 190 = 740, up 40 = 5.71% (material). Cost 720, unrealised +20.
    const alert = (await repo().listAlerts()).find((x) => x.automationId === a.id)!;
    expect(alert.title).toBe("Summary test summary for 2026-12-29: up 5.7%");
    expect(alert.materiality).toBe("material");
    expect(alert.reason).toBe(
      "Holdings worth $740.00 at the 2026-12-29 close, up $40.00 (5.7%) since 2026-12-28, not counting money added or taken out. " +
        "Unrealised gain +$20.00 on a cost base of $720.00. Biggest moves: BBB +10.0% (+$50.00), AAA −5.0% (−$10.00).",
    );
    expect(alert.evidence).toHaveLength(4);
  });

  it("margin of safety reads the latest published valuation and fires when the price is far enough below it", async () => {
    const [ccc] = (
      await client.query<{ id: string }>(
        `insert into securities (exchange_id, ticker, name, type, currency) select id, 'CCC', 'Gamma Ltd', 'stock', 'AUD' from exchanges where code = 'TST' returning id`,
      )
    ).rows.map((r) => r.id) as [string];
    const a = await repo().create({
      name: "CCC margin 25%",
      kind: "margin_of_safety",
      securityId: ccc,
      config: { minMarginPercent: "25" },
      schedule: "daily",
      minMateriality: "notable",
    });
    await price(ccc, "2026-12-14", "12.00");
    let out = await runAutomation(deps(), a, { trigger: "manual", runDate: plainDate("2026-12-14") });
    expect(out).toMatchObject({ status: "succeeded", alertsRaised: 0 });
    expect(JSON.stringify((await repo().listRuns(a.id))[0]!.results)).toContain("No accepted valuation yet.");

    // Example inputs give a base-case value of AUD 17.309091 per share.
    const version = await valuationsRepository(db, ALICE).saveVersion({
      securityId: ccc,
      asOf: plainDate("2026-12-16"),
      inputs: exampleValuationInputs,
      dataSnapshot: { source: "test" },
      changeSummary: "First valuation",
    });
    await price(ccc, "2026-12-17", "12.00");
    out = await runAutomation(deps(), a, { trigger: "manual", runDate: plainDate("2026-12-17") });
    expect(out).toMatchObject({ status: "succeeded", alertsRaised: 1 });
    const alert = (await repo().listAlerts()).find((x) => x.automationId === a.id)!;
    expect(alert.reason).toContain("30.7% below your valuation of $17.31 (valued 2026-12-16)");
    expect(alert.figures).toMatchObject({ close: "12", valuationVersionId: version.id });
    expect(alert.level).toBe(alert.materiality === "material" ? "act_now" : "review_today");
  });

  it("compares with the buy-below price when asked, from the same valuation and the policy's required return", async () => {
    const ccc = (await client.query<{ id: string }>(`select id from securities where ticker = 'CCC'`)).rows[0]!.id;
    const buyBelow = await deps().buyBelowValue(ccc, plainDate("2026-12-17"));
    // The example valuation has expected returns and the default policy a required return, so a buy-below price exists.
    expect(buyBelow).not.toBeNull();
    expect(buyBelow!.perShare.greaterThan(0)).toBe(true);
    const a = await repo().create({
      name: "CCC at buy-below",
      kind: "margin_of_safety",
      securityId: ccc,
      config: { minMarginPercent: "0", basis: "buy_below" },
      schedule: "daily",
      minMateriality: "notable",
    });
    await price(ccc, "2026-12-18", buyBelow!.perShare.times("1.1").toFixed(2));
    let out = await runAutomation(deps(), a, { trigger: "manual", runDate: plainDate("2026-12-18") });
    expect(out).toMatchObject({ status: "succeeded", alertsRaised: 0 });
    await eventsRepository(db, ALICE).addManual({ securityIds: [ccc], kind: "announcement", category: "guidance", occurredOn: plainDate("2026-12-19"), title: "Guidance cut (made-up)", materiality: "material", sourceDescription: "Made-up announcement" });
    await price(ccc, "2026-12-19", buyBelow!.perShare.times("0.99").toFixed(2));
    out = await runAutomation(deps(), a, { trigger: "manual", runDate: plainDate("2026-12-19") });
    expect(out).toMatchObject({ status: "succeeded", alertsRaised: 1 });
    const alert = (await repo().listAlerts()).find((x) => x.automationId === a.id)!;
    expect(alert.title).toBe("CCC is at or below its buy-below price");
    expect(alert.reason).toContain("below your buy-below price of $");
    expect(alert.reason).toContain("News came out after that valuation (2026-12-19: Guidance cut (made-up))");
    expect(alert.figures).toMatchObject({ buyBelow: buyBelow!.perShare.toString() });
  });

  it("counts pushed alerts for the weekly cap and marks each one once (D-041)", async () => {
    const r = repo();
    const ids = (await r.listAlerts()).map((a) => a.id).slice(0, 2);
    expect(ids.length).toBe(2);
    expect(await r.pushedSince(new Date("2026-12-01T00:00:00Z"))).toBe(0);
    expect(await r.markPushed(ids, new Date("2026-12-17T00:00:00Z"))).toBe(2);
    expect(await r.markPushed(ids, new Date("2026-12-18T00:00:00Z"))).toBe(0);
    expect(await r.pushedSince(new Date("2026-12-10T00:00:00Z"))).toBe(2);
    expect(await r.pushedSince(new Date("2026-12-17T00:00:01Z"))).toBe(0);
    expect(await automationsRepository(db, "00000000-0000-4000-8000-00000000000b").pushedSince(new Date("2026-12-01T00:00:00Z"))).toBe(0);
  });

  it("counts every new alert, puts an old urgent one first and marks done only what was there (Alerts screen)", async () => {
    const CARA = "00000000-0000-4000-8000-0000000000ca";
    await createUser(client, CARA, "cara@example.com");
    const add = (key: string, level: string, at: string, n = 1) =>
      client.query(
        `insert into alerts (user_id, materiality, title, reason, dedupe_key, level, created_at)
         select $1, 'notable', 'Made-up ' || $2 || i, 'Made-up.', $2 || i, $3::alert_level, $4::timestamptz from generate_series(1, $5::int) i`,
        [CARA, key, level, at, n],
      );
    await add("old-urgent", "act_now", "2026-12-01T00:00:00Z");
    await add("routine", "for_record", "2026-12-20T00:00:00Z", 5);
    await add("many", "review_today", "2026-12-10T00:00:00Z", 120);
    const r = automationsRepository(db, CARA);
    const first = await r.alertsForScreen({ unread: 100, read: 50 });
    expect(first.unread).toHaveLength(100);
    expect(first.unread[0]!.title).toBe("Made-up old-urgent1");
    expect(first.unreadByLevel).toEqual({ act_now: 1, review_today: 120, for_record: 5 });
    await add("later", "review_today", "2026-12-21T00:00:00Z");
    expect(await r.markAllRead(new Date("2026-12-20T12:00:00Z"))).toBe(126);
    const after = await r.alertsForScreen({ unread: 100, read: 50 });
    expect(after.unread.map((a) => a.title)).toEqual(["Made-up later1"]);
    expect(after.read).toHaveLength(50);
    expect((await repo().alertsForScreen({ unread: 100, read: 50 })).unread.some((a) => a.title.startsWith("Made-up later"))).toBe(false);
  });

  it("raises each bias flag once in a bias review (issue #197)", async () => {
    // Thesis v1 at 10, v2 written after a fall to 7.5 with nothing new in between.
    await price(bbb, "2026-01-02", "10");
    await price(bbb, "2026-04-01", "7.5");
    for (const [n, at] of [[1, "2026-01-02T03:00:00Z"], [2, "2026-04-01T03:00:00Z"]] as const) {
      await client.query(`insert into theses (user_id, security_id, version_number, statement, would_change_my_mind, created_at) values ($1, $2, $3, 'Made-up thesis.', 'Made-up test.', $4)`, [ALICE, bbb, n, at]);
    }
    const a = await repo().create({ name: "Bias review", kind: "bias_review", config: {}, schedule: "weekly", weekday: 1, minMateriality: "notable" });
    let out = await runAutomation(deps(), a, { trigger: "manual", runDate: plainDate("2026-04-06") });
    expect(out).toMatchObject({ status: "succeeded", alertsRaised: 1 });
    const alert = (await repo().listAlerts()).find((x) => x.automationId === a.id)!;
    expect(alert.title).toBe("BBB: Reasons rewritten after a price fall");
    expect(alert.reason).toContain("fell 25.0% (10 to 7.5)");
    out = await runAutomation(deps(), a, { trigger: "manual", runDate: plainDate("2026-04-13") });
    expect(out).toMatchObject({ status: "succeeded", alertsRaised: 0 });
  });

  it("raises risk signals once each: results coming up, a rising short position and insider selling (issue #251)", async () => {
    await catalystsRepository(db, ALICE).add({ securityId: aaa, kind: "results", eventDate: plainDate("2026-05-08"), confirmed: true, title: "Half-year results", sourceDescription: "Company calendar" });
    await sharedEventsRepository(db).record("asic-short-selling", [
      {
        externalId: "2026-05-01:BBB",
        kind: "short_position",
        category: "ownership",
        occurredOn: plainDate("2026-05-01"),
        publishedAt: null,
        title: "Short position up to 6.10% of shares (from 4.90%)",
        materiality: "material",
        url: null,
        details: { code: "BBB", percent: "6.10", previousPercent: "4.90", changePoints: "1.20" },
        securityIds: [bbb],
      },
    ]);
    // Made-up Form 4 totals: one insider sold US$1.5m on market.
    await sharedEventsRepository(db).record("sec-edgar", [
      {
        externalId: "0000000001-26-000001",
        kind: "insider_trade",
        category: "ownership",
        occurredOn: plainDate("2026-05-02"),
        publishedAt: null,
        title: "4: Doe Jane (director) sold 100,000 shares for about US$1,500,000",
        materiality: "notable",
        url: null,
        details: { form: "4", insider: { owner: "Doe Jane", soldValue: "1500000.00", underPlan: false, currency: "USD" } },
        securityIds: [aaa],
      },
    ]);
    const a = await repo().create({ name: "Risk signals", kind: "risk_signals", config: {}, schedule: "daily", minMateriality: "notable" });
    let out = await runAutomation(deps(), a, { trigger: "manual", runDate: plainDate("2026-05-04") });
    expect(out).toMatchObject({ status: "succeeded", alertsRaised: 3 });
    const raised = (await repo().listAlerts()).filter((x) => x.automationId === a.id);
    expect(raised.map((x) => x.title).sort()).toEqual(["AAA: insiders sold about US$1,500,000 on market", "AAA: results on 2026-05-08", "BBB: short position up to 6.10%"]);
    expect(raised.find((x) => x.title.startsWith("BBB"))).toMatchObject({ materiality: "material", level: "review_today" });
    expect((await repo().listRuns(a.id))[0]!.summary).toBe("Checked short position rising 1, insider selling 1, results coming up 1, 3 new alerts.");
    out = await runAutomation(deps(), a, { trigger: "manual", runDate: plainDate("2026-05-05") });
    expect(out).toMatchObject({ status: "succeeded", alertsRaised: 0 });
    expect((await repo().listRuns(a.id))[0]!.summary).toBe("Checked short position rising 1, insider selling 1, results coming up 1, 0 new alerts.");
  });

  it("alerts once to a share count that moved, late as the file is (D-183)", async () => {
    // Made-up count, ten days old when it arrives, as over Christmas.
    await sharedEventsRepository(db).record("asic-short-selling", [
      { externalId: "shares:BBB:112300000", kind: "public_record", category: "capital", occurredOn: plainDate("2026-08-03"), publishedAt: null, title: "Shares on the ASX up 12.3% to 112.3 million since 30 June: new shares were issued", materiality: "material", url: null, details: { record: "share_count", up: true, split: false }, securityIds: [bbb] },
    ]);
    const a = await repo().create({ name: "Share counts", kind: "risk_signals", config: {}, schedule: "daily", minMateriality: "notable" });
    expect(await runAutomation(deps(), a, { trigger: "manual", runDate: plainDate("2026-08-13") })).toMatchObject({ status: "succeeded", alertsRaised: 1 });
    const raised = (await repo().listAlerts()).filter((x) => x.automationId === a.id);
    expect(raised).toMatchObject([{ title: "BBB: shares on the ASX up 12.3% to 112.3 million since 30 June: new shares were issued", level: "review_today", materiality: "material" }]);
    expect(raised[0]!.reason).toContain("smaller part of the company");
    expect(await runAutomation(deps(), a, { trigger: "manual", runDate: plainDate("2026-08-14") })).toMatchObject({ alertsRaised: 0 });
  });

  it("warns once when a quarterly cash report shows little cash left, and not when there is plenty (D-191)", async () => {
    const event = (externalId: string, title: string, materiality: "info" | "notable" | "material", securityId: string) => ({ externalId, kind: "public_record" as const, category: "periodic_report" as const, occurredOn: plainDate("2026-07-29"), publishedAt: null, title, materiality, url: null, details: { record: "cash_runway", quarterEnded: "2026-06-30" }, securityIds: [securityId] });
    await sharedEventsRepository(db).record("asx-cash-flow", [event("c1", "Cash for about 1.8 more quarters at last quarter's spending", "material", bbb), event("c2", "Cash for about 9.1 more quarters at last quarter's spending", "info", aaa)]);
    const a = await repo().create({ name: "Low cash", kind: "risk_signals", config: {}, schedule: "daily", minMateriality: "info" });
    await runAutomation(deps(), a, { trigger: "manual", runDate: plainDate("2026-07-30") });
    const raised = () => repo().listAlerts().then((all) => all.filter((x) => x.automationId === a.id && x.title.includes("cash for")));
    expect(await raised()).toMatchObject([{ title: "BBB: cash for about 1.8 more quarters at last quarter's spending", level: "review_today", materiality: "material" }]);
    expect((await raised())[0]!.reason).toContain("quarter ended 2026-06-30");
    await runAutomation(deps(), a, { trigger: "manual", runDate: plainDate("2026-07-31") });
    expect(await raised()).toHaveLength(1);
  });

  it("tells a follower about material news at a linked company, once", async () => {
    // Made-up: Alpha (watched) supplies Gamma, which Alice does not follow.
    const ccc = (
      await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'GMX', 'Gamma Mining Ltd', 'stock', 'AUD' from exchanges where code = 'TST' returning id`)
    ).rows[0]!.id;
    await relationshipsRepository(db, ALICE).add({ kind: "supplier_to", from: { securityId: aaa }, to: { securityId: ccc }, category: "analytical_inference", note: "made-up link" });
    await sharedEventsRepository(db).record("test-source", [
      { externalId: "gamma-1", kind: "announcement", category: "guidance", occurredOn: plainDate("2026-06-02"), publishedAt: null, title: "Gamma cuts production guidance", materiality: "material", url: null, details: {}, securityIds: [ccc] },
      { externalId: "gamma-2", kind: "announcement", category: "other", occurredOn: plainDate("2026-06-02"), publishedAt: null, title: "Gamma names a new secretary", materiality: "info", url: null, details: {}, securityIds: [ccc] },
    ]);
    const a = await repo().create({ name: "Risk signals 2", kind: "risk_signals", config: {}, schedule: "daily", minMateriality: "notable" });
    expect(await runAutomation(deps(), a, { trigger: "manual", runDate: plainDate("2026-06-03") })).toMatchObject({ status: "succeeded", alertsRaised: 1 });
    const raised = (await repo().listAlerts()).filter((x) => x.automationId === a.id);
    expect(raised.map((x) => [x.securityId, x.title])).toEqual([[aaa, "AAA: material news at TST:GMX"]]);
    expect(raised[0]!.reason).toContain("Your links say AAA supplies TST:GMX");
    expect(await runAutomation(deps(), a, { trigger: "manual", runDate: plainDate("2026-06-04") })).toMatchObject({ alertsRaised: 0 });
  });

  it("passes on a warning of the daily scan for a watched company once, not for one nobody follows", async () => {
    const other = (await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'DDD', 'Delta Ltd', 'stock', 'AUD' from exchanges where code = 'TST' returning id`)).rows[0]!.id;
    const today = dateInTimeZone(new Date(), "Australia/Sydney");
    const warning = { kind: "quarter_turned_down" as const, direction: "warning" as const, summary: "Made-up: sales growth slowed.", firstAvailableOn: today, card: {} };
    for (const id of [aaa, other]) await ideasRepository(db, ALICE).recordSignal(id, warning, "quarter:made-up", today);
    const a = await repo().create({ name: "Risk signals 3", kind: "risk_signals", config: {}, schedule: "daily", minMateriality: "notable" });
    await runAutomation(deps(), a, { trigger: "manual", runDate: today });
    const raised = (await repo().listAlerts()).filter((x) => x.automationId === a.id);
    expect(raised.filter((x) => x.reason.includes("sales growth slowed")).map((x) => [x.securityId, x.title])).toEqual([[aaa, "AAA: latest quarter turning down"]]);
    expect(await runAutomation(deps(), a, { trigger: "manual", runDate: addDays(today, 1) })).toMatchObject({ alertsRaised: 0 });
  });

  it("raises one alert per big story at a followed company, act now when it is owned (D-189)", async () => {
    // Made-up news: Beta gets a bid, announced under two near-identical headlines, and a class action, which has its own alert.
    const on = plainDate("2026-09-08");
    const news = (externalId: string, title: string, category: "takeover" | "other", securityId: string) => ({ externalId, kind: "announcement" as const, category, occurredOn: on, publishedAt: null, title, materiality: "material" as const, url: null, details: {}, securityIds: [securityId] });
    const nobody = (await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'EEE', 'Epsilon Ltd', 'stock', 'AUD' from exchanges where code = 'TST' returning id`)).rows[0]!.id;
    await sharedEventsRepository(db).record("financial-filings", [news("bid-1", "Delta Proposal - Board Rejects Control Without a Premium", "takeover", aaa), news("bid-2", "Delta Proposal - Board Unanimously Rejects Control Without a Premium", "takeover", aaa), news("claim", "Class Action", "other", aaa), news("bid-3", "Takeover Offer Received", "takeover", nobody)]);
    const a = await repo().create({ name: "Risk signals 5", kind: "risk_signals", config: {}, schedule: "daily", minMateriality: "notable" });
    const run = (day: string, held: string[]) => runAutomation({ ...deps(), heldSecurities: async () => new Set(held) }, a, { trigger: "manual", runDate: plainDate(day) });
    await run("2026-09-09", [aaa]);
    const raised = (await repo().listAlerts()).filter((x) => x.automationId === a.id && x.reason.includes("2026-09-08"));
    expect(raised.map((x) => [x.securityId, x.title.replace("Unanimously ", ""), x.level]).sort()).toEqual([
      [aaa, "AAA: Delta Proposal - Board Rejects Control Without a Premium", "act_now"],
      [aaa, "AAA: class action", "review_today"],
    ]);
    expect(await run("2026-09-10", [aaa])).toMatchObject({ alertsRaised: 0 });
  });

  it("warns about a late report filed weeks ago that Orion only received now, not about its quiet release time (D-124)", async () => {
    const today = dateInTimeZone(new Date(), "Australia/Sydney");
    const filed = (externalId: string, title: string, form: string) => ({ externalId, kind: "filing" as const, category: "results" as const, occurredOn: addDays(today, -20), publishedAt: null, title, materiality: "material" as const, url: null, details: { form, items: [] }, securityIds: [aaa] });
    await sharedEventsRepository(db).record("sec-edgar", [filed("made-up-nt", "NT 10-Q: late filing notice", "NT 10-Q"), filed("made-up-q", "10-Q: quarterly report", "10-Q")]);
    const a = await repo().create({ name: "Risk signals 4", kind: "risk_signals", config: {}, schedule: "daily", minMateriality: "notable" });
    await runAutomation(deps(), a, { trigger: "manual", runDate: today });
    const raised = (await repo().listAlerts()).filter((x) => x.automationId === a.id && x.reason.includes("10-Q"));
    expect(raised.map((x) => x.title)).toEqual(["AAA: report will be late"]);
  });
});
