import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { plainDate, toDecimal } from "@/core/finance";
import { scanSignalsHandler } from "@/core/jobs/handlers/scan-signals";
import type { JobContext } from "@/core/jobs/runner";
import { answeredCount } from "@/core/research/idea-card";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up securities, prices and valuations.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const ids: Record<string, string> = {};
const ctx = (day: string) => ({ job: { payload: { day } }, step: <T>(_key: string, fn: () => Promise<T>) => fn() }) as unknown as JobContext;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  for (const code of ["SGA", "SGB", "SGC"]) {
    const r = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, $1, 'Made-up', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`, [code]);
    ids[code] = r.rows[0]!.id;
  }
  for (const code of ["SGA", "SGB", "SGC"]) {
    await valuationsRepository(db, ALICE).saveVersion({ securityId: ids[code]!, asOf: plainDate("2026-12-16"), inputs: exampleValuationInputs, dataSnapshot: { source: "test" } });
  }
  // SGC is already an idea with ollie's own card: the signal is recorded but changes neither.
  await ideasRepository(db, ALICE).addStep(ids.SGC!, { stage: "spotted", reason: "Made-up: ollie's own idea.", source: "Made-up newsletter", occurredOn: plainDate("2026-12-01") });
});

describe("signals", () => {
  it("reads the bear value of the latest valuation per security", async () => {
    const bears = await valuationsRepository(db, ALICE).latestBearValues();
    expect(bears.size).toBe(3);
    // Golden value of the example inputs' bear scenario (core/valuation/inputs.test.ts).
    expect(bears.get(ids.SGA!)!.bearValue.toFixed(6)).toBe("6.590909");
    expect((await valuationsRepository(db, BOB).latestBearValues()).size).toBe(0);
  });

  it("opens an idea with a first card when the close is below the bear value, once per valuation version", async () => {
    const close = (securityId: string, price: string) => ({ securityId, date: plainDate("2026-12-18"), close: toDecimal(price), currency: "AUD" as never, provider: "test" });
    const handler = scanSignalsHandler({
      users: async () => [ALICE],
      valuationsFor: (u) => valuationsRepository(db, u),
      ideasFor: (u) => ideasRepository(db, u),
      prices: { latestCloses: async () => new Map([ [ids.SGA!, close(ids.SGA!, "5.00")], [ids.SGB!, close(ids.SGB!, "7.00")], [ids.SGC!, close(ids.SGC!, "6.00")] ]) },
    });
    expect(await handler(ctx("2026-12-19"))).toEqual({ day: "2026-12-19", recorded: 2, opened: 1 });
    // Same valuation version: nothing new the next day.
    expect(await handler(ctx("2026-12-20"))).toEqual({ day: "2026-12-20", recorded: 0, opened: 0 });

    const repo = ideasRepository(db, ALICE);
    const [step] = await repo.history(ids.SGA!);
    expect(step).toMatchObject({ stage: "spotted", source: "Orion signal: Price below the value if it goes badly", occurredOn: "2026-12-19" });
    expect(step!.reason).toMatch(/^Price \$5\.00 on 2026-12-18 is 24\.1% below the bear-case value of \$6\.59/);
    const card = (await repo.latestCards([ids.SGA!])).get(ids.SGA!)!;
    expect(card).toMatchObject({ versionNumber: 1, source: "price_below_bear_case", firstAvailableOn: "2026-12-18" });
    expect(answeredCount(card.answers)).toBe(4);

    expect(await repo.history(ids.SGB!)).toEqual([]);
    expect((await repo.history(ids.SGC!)).map((s) => s.source)).toEqual(["Made-up newsletter"]);
    expect((await repo.signals(ids.SGC!)).map((s) => s.kind)).toEqual(["price_below_bear_case"]);
    // ollie had no card on SGC, so the signal writes the first one.
    expect((await repo.latestCards([ids.SGC!])).get(ids.SGC!)?.source).toBe("price_below_bear_case");

    const audits = await client.query<{ n: number }>("select count(*)::int as n from audit_log where entity_type = 'idea_signals'");
    expect(audits.rows[0]!.n).toBe(2);
  });

  it("records short interest turning from ASIC events, and skips a price below the bear case when quality is under 65", async () => {
    const ev = (on: string, percent: string) => ({ kind: "short_position", source: "asic-short-selling", occurredOn: plainDate(on), retrievedAt: new Date(`${on}T10:00:00Z`), details: { percent }, securities: [{ id: ids.SGB! }] });
    const handler = scanSignalsHandler({
      users: async () => [ALICE],
      valuationsFor: (u) => valuationsRepository(db, u),
      ideasFor: (u) => ideasRepository(db, u),
      prices: { latestCloses: async () => new Map([[ids.SGB!, { securityId: ids.SGB!, date: plainDate("2026-12-18"), close: toDecimal("5.00"), currency: "AUD" as never, provider: "test" }]]) },
      scoresFor: () => ({ latestBySecurity: async () => new Map([[ids.SGB!, { quality: { total: toDecimal(60) } as never }]]) }),
      eventsFor: () => ({ between: async () => [ev("2026-12-15", "6"), ev("2026-10-20", "9")] as never }),
    });
    expect(await handler(ctx("2026-12-19"))).toEqual({ day: "2026-12-19", recorded: 1, opened: 1 });
    const repo = ideasRepository(db, ALICE);
    expect((await repo.signals(ids.SGB!)).map((s) => [s.kind, s.reference, s.firstAvailableOn])).toEqual([["short_interest_falling", "asic:2026-12-15", "2026-12-15"]]);
    expect((await repo.history(ids.SGB!))[0]).toMatchObject({ source: "Orion signal: Short interest falling" });
  });

  it("records insider buying once a month and SEC warnings once per filing, without opening an idea for a warning", async () => {
    const sec = (id: string, on: string, kind: string, details: object) => ({ id, kind, source: "sec-edgar", occurredOn: plainDate(on), retrievedAt: new Date(`${on}T10:00:00Z`), details, securities: [{ id: ids.SGA! }] });
    const form4 = (id: string, on: string, owner: string, roles: string[], boughtValue: string) => sec(id, on, "insider_trade", { form: "4", insider: { owner, roles, officerTitle: null, boughtValue } });
    const rows = [
      form4("e1", "2026-12-15", "Made-up A", ["director"], "20000"),
      form4("e2", "2026-12-17", "Made-up B", ["officer"], "30000"),
      form4("e3", "2026-12-18", "Made-up Fund", ["ten_percent_owner"], "9000000"),
      sec("e4", "2026-12-18", "filing", { form: "NT 10-Q", items: [] }),
      sec("e5", "2026-11-25", "filing", { form: "8-K", items: ["4.01"] }),
      // As old as e5, but Orion only received it now, when it started reading the company (D-124).
      { ...sec("e11", "2026-11-25", "filing", { form: "8-K", items: ["4.02"] }), retrievedAt: new Date("2026-12-18T10:00:00Z") },
      // Too old for the insiders' 30 days, whatever the wider window reads.
      form4("e12", "2026-11-15", "Made-up C", ["director"], "70000"),
      // Orion's wording comparisons: only the report that changed a lot becomes a signal.
      { ...sec("e6", "2026-12-15", "filing", { form: "10-K", changedALot: true, cosine: "0.9000", jaccard: "0.5500", comparedWithFiledOn: "2025-12-16" }), source: "sec-wording" },
      { ...sec("e7", "2026-12-16", "filing", { form: "10-Q", changedALot: false, cosine: "0.9990", jaccard: "0.9000", comparedWithFiledOn: "2025-12-16" }), source: "sec-wording" },
      // A first 13D about this company, and one about a stake it holds elsewhere.
      sec("e10", "2026-12-16", "filing", { form: "SCHEDULE 13D", stake: { holder: "Made-up Activist", percent: "6.1", ofThisCompany: true } }),
      sec("e9", "2026-12-16", "filing", { form: "SCHEDULE 13D", stake: { holder: "Made-up Activist", percent: "6.1", ofThisCompany: false } }),
      // A darker tone is its own warning, even when the wording hardly changed.
      {
        ...sec("e8", "2026-12-17", "filing", {
          form: "10-Q",
          changedALot: false,
          cosine: "0.9990",
          jaccard: "0.9000",
          comparedWithFiledOn: "2025-12-17",
          tone: { before: 20, after: 21, rose: false, rising: [{ term: "going concern", before: 0, after: 2 }], newSevere: ["going concern"] },
        }),
        source: "sec-wording",
      },
    ];
    const handler = scanSignalsHandler({
      users: async () => [BOB],
      valuationsFor: (u) => valuationsRepository(db, u),
      ideasFor: (u) => ideasRepository(db, u),
      prices: { latestCloses: async () => new Map() },
      eventsFor: () => ({ between: async () => rows as never }),
    });
    expect(await handler(ctx("2026-12-19"))).toMatchObject({ recorded: 6, opened: 1 });
    expect(await handler(ctx("2026-12-20"))).toMatchObject({ recorded: 0 });
    const signals = await ideasRepository(db, BOB).signals(ids.SGA!);
    expect(signals.map((s) => [s.kind, s.reference]).sort()).toEqual([["cautious_tone", "event:e8:tone"], ["figures_unreliable", "event:e11"], ["insider_buying", "insider-buying:2026-12"], ["late_report", "event:e4"], ["substantial_holder", "event:e10"], ["wording_changed", "event:e6"]]);
    expect(signals.find((s) => s.kind === "cautious_tone")?.summary).toContain('newly says "going concern"');
    expect(signals.find((s) => s.kind === "insider_buying")?.summary).toContain("US$ 50,000");
  });

  it("records one class action and one insider sale warning for an ASX company, even when the source lists each twice", async () => {
    const asx = (id: string, title: string) => ({ id, kind: "announcement", title, source: "financial-filings", occurredOn: plainDate("2026-12-18"), retrievedAt: new Date("2026-12-18T10:00:00Z"), details: {}, securities: [{ id: ids.SGA! }] });
    const rows = [asx("c1", "Made-up Limited: Class Action"), asx("c2", "Class Action"), asx("c3", "Class action settlement"), asx("c4", "Sale of shares by founders"), asx("c5", "Director share sale")];
    const handler = scanSignalsHandler({
      users: async () => [BOB],
      valuationsFor: (u) => valuationsRepository(db, u),
      ideasFor: (u) => ideasRepository(db, u),
      prices: { latestCloses: async () => new Map() },
      eventsFor: () => ({ between: async () => rows as never }),
    });
    expect(await handler(ctx("2026-12-19"))).toMatchObject({ recorded: 2, opened: 0 });
    expect(await handler(ctx("2026-12-20"))).toMatchObject({ recorded: 0 });
    const found = (await ideasRepository(db, BOB).signals(ids.SGA!)).filter((s) => s.kind === "class_action" || s.kind === "director_selling");
    expect(found.map((s) => [s.direction, s.reference]).sort()).toEqual([["warning", "class-action:2026-12"], ["warning", "director-selling:2026-12"]]);
  });

  it("records one signal when results filed twice met one strong reaction", async () => {
    const added = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'SGD', 'Made-up', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`);
    const id = added.rows[0]!.id;
    const results = (eventId: string, on: string, form: string, title: string) => ({ id: eventId, kind: "filing", category: "results", title, source: "sec-edgar", occurredOn: plainDate(on), retrievedAt: new Date(`${on}T10:00:00Z`), details: { form }, securities: [{ id: id }] });
    const rows = [results("r1", "2026-12-14", "8-K", "8-K: results of operations"), results("r2", "2026-12-15", "10-Q", "10-Q: quarterly report"), results("r3", "2026-12-15", "10-Q/A", "10-Q/A: quarterly report (amended)")];
    const close = (date: string, price: string, volume: string) => ({ securityId: id, date: plainDate(date), close: toDecimal(price), currency: "AUD" as never, provider: "test", volume: toDecimal(volume) });
    const closes = [...["01", "02", "03", "04", "07", "08", "09", "10", "11"].map((d) => close(`2026-12-${d}`, "10.00", "1000")), close("2026-12-14", "10.00", "1000"), close("2026-12-15", "8.50", "5000"), close("2026-12-16", "8.60", "2000")];
    const handler = scanSignalsHandler({
      users: async () => [BOB],
      valuationsFor: (u) => valuationsRepository(db, u),
      ideasFor: (u) => ideasRepository(db, u),
      prices: { latestCloses: async () => new Map(), closesBetween: async () => closes as never },
      eventsFor: () => ({ between: async () => rows as never }),
    });
    expect(await handler(ctx("2026-12-17"))).toMatchObject({ recorded: 1, opened: 0 });
    expect(await handler(ctx("2026-12-18"))).toMatchObject({ recorded: 0 });
    const found = (await ideasRepository(db, BOB).signals(id)).filter((x) => x.kind === "results_reaction");
    expect(found.map((x) => [x.direction, x.reference])).toEqual([["warning", "results-reaction:2026-12-15"]]);
  });

  it("records a turn in the newest quarter once, from stored accounts", async () => {
    const added = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'SGE', 'Made-up', 'stock', 'USD' from exchanges where code = 'NYSE' returning id`);
    const id = added.rows[0]!.id;
    const quarter = (end: string, revenue: string, operating: string) => ({ type: "income" as const, fiscalPeriod: `Quarter to ${end}`, periodEnd: plainDate(end), periodLength: "quarter" as const, currency: "USD" as never, unit: toDecimal("1"), lineItems: [{ code: "revenue", value: toDecimal(revenue) }, { code: "operating_income", value: toDecimal(operating) }] });
    const accounts = [quarter("2025-06-30", "100", "10"), quarter("2025-09-30", "100", "10"), quarter("2026-06-30", "120", "12"), quarter("2026-09-30", "105", "2.1")];
    const handler = scanSignalsHandler({
      users: async () => [BOB],
      valuationsFor: (u) => valuationsRepository(db, u),
      ideasFor: (u) => ideasRepository(db, u),
      prices: { latestCloses: async () => new Map() },
      usAccountsFor: async () => new Map([[id, accounts]]),
    });
    expect(await handler(ctx("2026-12-19"))).toMatchObject({ recorded: 1, opened: 0 });
    expect(await handler(ctx("2026-12-20"))).toMatchObject({ recorded: 0 });
    const [found] = await ideasRepository(db, BOB).signals(id);
    expect(found).toMatchObject({ kind: "quarter_turned_down", direction: "warning", reference: "quarter:2026-09-30" });
    expect(found!.summary).toContain("sales grew 5% on a year earlier, after 20% in Quarter to 2026-06-30, and the operating margin went from 10% to 2%");
  });

  it("turns ASX notices into director-buying, director-selling and new-holder signals, leaving out index funds and unread notices", async () => {
    const notice = (id: string, on: string, details: object) => ({ id, kind: "insider_trade", source: "asx-notices", occurredOn: plainDate(on), retrievedAt: new Date(`${on}T10:00:00Z`), details, securities: [{ id: ids.SGB! }] });
    const trade = (director: string, side: string, valueAud: string | null) => ({ directors: [{ status: "read", director, side, valueAud, nature: "On-market trade" }] });
    const holding = (holder: string, passive: boolean, sameCompany = true) => ({ holding: { status: "read", company: "Made-up", holder, beforePercent: "0", afterPercent: "5.68", passive, sameCompany } });
    const rows = [
      notice("n1", "2026-12-10", trade("Made-up A", "buy", "20000.00")),
      notice("n2", "2026-12-17", trade("Made-up B", "buy", "30000.00")),
      notice("n3", "2026-12-17", trade("Made-up C", "sell", "1900000.00")),
      notice("n4", "2026-12-17", { directors: [{ status: "unreadable", reason: "a field of the form is missing" }] }),
      notice("n5", "2026-12-16", holding("Made-up Partners", false)),
      notice("n6", "2026-12-16", holding("BlackRock", true)),
      notice("n7", "2026-12-16", holding("Made-up Partners", false, false)),
    ];
    const handler = scanSignalsHandler({
      users: async () => [BOB],
      valuationsFor: (u) => valuationsRepository(db, u),
      ideasFor: (u) => ideasRepository(db, u),
      prices: { latestCloses: async () => new Map() },
      eventsFor: () => ({ between: async () => rows as never }),
    });
    expect(await handler(ctx("2026-12-19"))).toMatchObject({ recorded: 3, opened: 1 });
    expect(await handler(ctx("2026-12-20"))).toMatchObject({ recorded: 0 });
    const signals = await ideasRepository(db, BOB).signals(ids.SGB!);
    expect(signals.map((x) => [x.kind, x.reference]).sort()).toEqual([["director_buying", "director-buying:2026-12"], ["director_selling", "director-selling:2026-12"], ["substantial_holder", "event:n5"]]);
    expect(signals.find((x) => x.kind === "director_buying")?.summary).toBe("2 directors bought shares on market within 30 days (A$ 50,000 in total)");
  });

  it("keeps signals permanent and private", async () => {
    await expect(client.query("update idea_signals set summary = 'x'")).rejects.toThrow();
    expect(await ideasRepository(db, BOB).signals(ids.SGC!)).toEqual([]);
    const rows = await asUser(client, BOB, (c) => c.query(`select * from idea_signals where user_id = '${ALICE}'`));
    expect(rows.rows).toEqual([]);
  });
});
