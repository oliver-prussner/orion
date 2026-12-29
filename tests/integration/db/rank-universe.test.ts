import { secFrameKey } from "@/core/marketdata";
import { universeSyncRequests } from "@/core/research/universe";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { dateInTimeZone, plainDate, toDecimal } from "@/core/finance";
import { ideasRepository, lastDiscoveryDay } from "@/core/db/repositories/ideas";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { universeRepository, type NewUniverseFigure } from "@/core/db/repositories/universe";
import { allUserIds } from "@/core/db/repositories/users";
import { followedSecurityIds, watchlistsRepository } from "@/core/db/repositories/watchlists";
import { INFLECTION_CANDIDATES, rankUniverseHandler, REFILL_BELOW } from "@/core/jobs/handlers/rank-universe";
import type { JobContext } from "@/core/jobs/runner";
import { createTestDatabase, createUser } from "./test-database";

// Made-up filers and figures.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const ctx = (day: string) => ({ job: { payload: { day } }, step: <T>(_key: string, fn: () => Promise<T>) => fn() }) as unknown as JobContext;

function figures(cik: string, scale: number, margin: string): NewUniverseFigure[] {
  const m = (v: number) => String(Math.round(v * scale));
  const f = (metric: string, concept: string, period: string, value: string): NewUniverseFigure => ({
    cik,
    metric,
    concept,
    period,
    periodEnd: period.startsWith("CY2024") ? "2024-12-31" : "2025-12-31",
    value,
    accession: `000000${cik}-26-000001`,
  });
  return [
    f("revenue", "Revenues", "CY2024", m(1000)),
    f("revenue", "Revenues", "CY2025", m(1200)),
    f("operating_income", "OperatingIncomeLoss", "CY2025", String(Math.round(1200 * scale * Number(margin)))),
    f("net_income", "NetIncomeLoss", "CY2025", m(150)),
    f("operating_cash_flow", "NetCashProvidedByUsedInOperatingActivities", "CY2025", m(200)),
    f("capital_expenditure", "PaymentsToAcquirePropertyPlantAndEquipment", "CY2025", m(40)),
    f("shareholders_equity", "StockholdersEquity", "CY2024Q4I", m(900)),
    f("shareholders_equity", "StockholdersEquity", "CY2025Q4I", m(1000)),
    f("long_term_debt", "LongTermDebtNoncurrent", "CY2025Q4I", m(300)),
  ];
}

// Turning up but not (yet) good: growth 5% -> 25%, margin 4% -> 10%, shares down 5%; too little measured for the pre-screen.
function turning(): NewUniverseFigure[] {
  const f = (metric: string, concept: string, period: string, value: string): NewUniverseFigure => ({
    cik: "15",
    metric,
    concept,
    period,
    periodEnd: `${period.slice(2, 6)}-12-31`,
    value,
    accession: "00000015-26-000001",
  });
  return [
    f("revenue", "Revenues", "CY2023", "400000000"),
    f("revenue", "Revenues", "CY2024", "420000000"),
    f("revenue", "Revenues", "CY2025", "525000000"),
    f("operating_income", "OperatingIncomeLoss", "CY2024", "16800000"),
    f("operating_income", "OperatingIncomeLoss", "CY2025", "52500000"),
    f("diluted_shares", "WeightedAverageNumberOfDilutedSharesOutstanding", "CY2024", "100000000"),
    f("diluted_shares", "WeightedAverageNumberOfDilutedSharesOutstanding", "CY2025", "95000000"),
  ];
}

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const universe = universeRepository(db);
  const at = new Date("2026-12-05T00:00:00Z");
  await universe.saveCompanies(
    [
      { cik: "11", name: "Top Example Corp", ticker: "TOPX", exchange: "Nasdaq" },
      { cik: "12", name: "Second Example Inc", ticker: "SECX", exchange: "NYSE" },
      { cik: "13", name: "Over The Counter Example", ticker: "OTCX", exchange: "OTC" },
      { cik: "14", name: "Tiny Example Co", ticker: "TINX", exchange: "Nasdaq" },
      { cik: "15", name: "Turning Example Corp", ticker: "TRNX", exchange: "Nasdaq" },
    ],
    at,
  );
  await universe.saveFigures([...figures("11", 1_000_000, "0.30"), ...figures("12", 1_000_000, "0.12"), ...figures("13", 1_000_000, "0.40"), ...figures("14", 10_000, "0.40"), ...turning()], at);
  // Alice already watches the second company.
  const second = await securityMasterRepository(db).ensure({ exchangeCode: "NYSE", ticker: "SECX", name: "Second Example Inc", type: "stock", currency: "USD" }, ALICE, "test");
  const list = await watchlistsRepository(db, ALICE).createWatchlist({ name: "Mine" });
  await watchlistsRepository(db, ALICE).addItem({ watchlistId: list.id, securityId: second.id });
});

const handler = (inflectionCandidates = 10, anyDay = false) =>
  rankUniverseHandler({
    anyDay,
    lastFoundOn: () => lastDiscoveryDay(db),
    inflectionCandidates,
    universe: universeRepository(db),
    users: () => allUserIds(db),
    ideasFor: (userId) => ideasRepository(db, userId),
    followed: (userId) => followedSecurityIds(db, userId),
    securities: securityMasterRepository(db),
    // Made-up Form 4 totals: insiders bought US$250k of the company turning up.
    insiderBuys: async (cik) => (cik === "15" ? toDecimal("250000") : toDecimal("0")),
  });

describe("rank-universe", () => {
  it("runs monthly once it has found someone, and not twice within three weeks", async () => {
    const after = (last: string) => rankUniverseHandler({
      lastFoundOn: async () => plainDate(last),
      universe: universeRepository(db),
      users: async () => [],
      ideasFor: (userId) => ideasRepository(db, userId),
      followed: (userId) => followedSecurityIds(db, userId),
      securities: securityMasterRepository(db),
    });
    expect(await after("2026-11-07")(ctx("2026-12-06"))).toMatchObject({ skipped: expect.stringContaining("first Saturday") });
    // A first run on 30 December is not followed by another batch on Saturday 2 January, but February's goes ahead.
    expect(await after("2026-12-30")(ctx("2027-01-02"))).toMatchObject({ skipped: expect.stringContaining("2026-12-30") });
    expect(await after("2026-12-30")(ctx("2027-02-06"))).toMatchObject({ listed: 2 });
  });

  it("runs again on any morning, only for users whose found companies are nearly all researched (D-088)", async () => {
    const recorded: string[] = [];
    const refill = (alice: number, bob: number) => rankUniverseHandler({
      lastFoundOn: async () => plainDate("2026-12-30"),
      toResearch: async (userId) => (userId === ALICE ? alice : bob),
      universe: universeRepository(db),
      users: async () => [ALICE, BOB],
      ideasFor: (userId) => ({ ...ideasRepository(db, userId), recordSignal: async () => (recorded.push(userId), { recorded: true, openedIdea: true, wroteCard: true }) }),
      followed: (userId) => followedSecurityIds(db, userId),
      securities: securityMasterRepository(db),
    });
    expect(await refill(REFILL_BELOW, REFILL_BELOW)(ctx("2027-01-06"))).toMatchObject({ skipped: expect.stringContaining("2026-12-30") });
    expect(recorded).toEqual([]);
    // A Wednesday a week after the last search: Bob has run low, Alice has not.
    expect(await refill(REFILL_BELOW, REFILL_BELOW - 1)(ctx("2027-01-06"))).toMatchObject({ opened: 2 });
    expect(new Set(recorded)).toEqual(new Set([BOB]));
  });

  it("does not bring back a company Claude looked at and passed over (D-155)", async () => {
    const opened = async (passedOver?: () => Promise<ReadonlySet<string>>) => {
      const ids: string[] = [];
      await rankUniverseHandler({
        anyDay: true,
        lastFoundOn: async () => null,
        universe: universeRepository(db),
        users: async () => [ALICE],
        // Records nothing, so the next tests start clean.
        ideasFor: (userId) => ({ ...ideasRepository(db, userId), recordSignal: async (id) => (ids.push(id), { recorded: false, openedIdea: false, wroteCard: false }) }),
        followed: (userId) => followedSecurityIds(db, userId),
        securities: securityMasterRepository(db),
        passedOver,
      })(ctx("2026-12-05"));
      return ids;
    };
    const all = await opened();
    const first = (await securityMasterRepository(db).findByIdsWithExchange(all)).get(all[0]!)!;
    expect(await opened(async () => new Set([`${first.exchangeCode}:${first.ticker}`]))).toEqual(all.slice(1));
  });

  it("passes over a bank or insurer and opens the next company; an unread industry is kept (D-076)", async () => {
    const recorded: string[] = [];
    const asked: string[] = [];
    const run = rankUniverseHandler({
      anyDay: true,
      lastFoundOn: async () => null,
      universe: universeRepository(db),
      users: async () => [ALICE, BOB],
      // Records nothing, so the next tests start clean.
      ideasFor: () => ({ pipeline: async () => [], recordSignal: async (id: string) => (recorded.push(id), { recorded: true, openedIdea: true }) }) as never,
      followed: async () => new Set(),
      securities: { findActive: async () => new Map(), ensure: async (s: { ticker: string }) => ({ id: s.ticker }) } as never,
      industryOf: async (cik) => (asked.push(cik), cik === "11" ? "6331" : null),
    });
    expect(await run(ctx("2026-12-05"))).toMatchObject({ listed: 2, wrongIndustry: 1, opened: 2 });
    expect(recorded).toEqual(["SECX", "SECX"]);
    // Asked once each, not once per user.
    expect(asked).toEqual(["11", "12"]);
  });

  it("passes over a company whose accounts were late or withdrawn in the past year; unread filings keep it (D-128)", async () => {
    const recorded: string[] = [];
    const asked: string[] = [];
    const run = (filings: Record<string, { form: string; items: string[] }[] | null>) =>
      rankUniverseHandler({
        anyDay: true,
        lastFoundOn: async () => null,
        universe: universeRepository(db),
        users: async () => [ALICE],
        ideasFor: () => ({ pipeline: async () => [], recordSignal: async (id: string) => (recorded.push(id), { recorded: true, openedIdea: true }) }) as never,
        followed: async () => new Set(),
        securities: { findActive: async () => new Map(), ensure: async (s: { ticker: string }) => ({ id: s.ticker }) } as never,
        filingsOf: async (cik, since) => (asked.push(`${cik}@${since}`), (filings[cik]?.map((x) => ({ ...x, filingDate: plainDate("2026-03-02") })) ?? null) as never),
      })(ctx("2026-12-05"));
    expect(await run({ "11": [{ form: "NT 10-K", items: [] }] })).toMatchObject({ lateOrWithdrawn: 1, wrongIndustry: 0, opened: 1 });
    expect(recorded).toEqual(["SECX"]);
    expect(asked).toEqual(["11@2025-12-05", "12@2025-12-05"]);
    // A change of auditor alone does not leave a company out.
    expect(await run({ "11": [{ form: "8-K", items: ["4.01"] }] })).toMatchObject({ lateOrWithdrawn: 0, opened: 2 });
  });

  it("waits, by failing so it is retried, while SEC's figures are only partly read", async () => {
    const wanted = universeSyncRequests(2025).map((r) => secFrameKey(r.concept, r.unit, r.period));
    const run = (read: string[]) =>
      rankUniverseHandler({
        anyDay: true,
        lastFoundOn: async () => null,
        universe: universeRepository(db),
        framesRead: async () => new Set(read),
        users: async () => [],
        ideasFor: (userId) => ideasRepository(db, userId),
        followed: (userId) => followedSecurityIds(db, userId),
        securities: securityMasterRepository(db),
      })(ctx("2026-12-05"));
    await expect(run(wanted.slice(0, 20))).rejects.toThrow(/not read yet/);
    // One tag SEC has no figures for does not stop the search.
    expect(await run(wanted.slice(1))).toMatchObject({ listed: 2 });
  });

  it("fails, so it is retried, when no pre-screened company has a ticker", async () => {
    const real = universeRepository(db);
    const noTickers = rankUniverseHandler({
      lastFoundOn: () => lastDiscoveryDay(db),
      universe: { figures: real.figures, companies: async () => (await real.companies()).map((c) => ({ ...c, ticker: null, exchange: null })) },
      users: async () => [],
      ideasFor: (userId) => ideasRepository(db, userId),
      followed: (userId) => followedSecurityIds(db, userId),
      securities: securityMasterRepository(db),
    });
    await expect(noTickers(ctx("2026-12-05"))).rejects.toThrow("ticker list");
  });

  it("leaves the inflection screen off by default (D-050 backtest)", async () => {
    let lookups = 0;
    const off = rankUniverseHandler({
      lastFoundOn: () => lastDiscoveryDay(db),
      universe: universeRepository(db),
      // No users, so this run records nothing and the next test starts clean.
      users: async () => [],
      ideasFor: (userId) => ideasRepository(db, userId),
      followed: (userId) => followedSecurityIds(db, userId),
      securities: securityMasterRepository(db),
      insiderBuys: async () => {
        lookups += 1;
        return toDecimal("0");
      },
    });
    // The checks still run and are counted, but no Form 4 is read and none is opened.
    expect(await off(ctx("2026-12-05"))).toMatchObject({ turning: 1, recorded: 0 });
    expect(lookups).toBe(0);
    expect(INFLECTION_CANDIDATES).toBe(0);
  });

  it("does not wait for a Saturday while it has never found anyone", async () => {
    expect(await lastDiscoveryDay(db)).toBeNull();
    const first = rankUniverseHandler({
      lastFoundOn: () => lastDiscoveryDay(db),
      universe: universeRepository(db),
      users: async () => [],
      ideasFor: (userId) => ideasRepository(db, userId),
      followed: (userId) => followedSecurityIds(db, userId),
      securities: securityMasterRepository(db),
    });
    expect(await first(ctx("2026-12-01"))).toMatchObject({ day: "2026-12-01", listed: 2 });
  });

  it("opens the best listed companies each user does not follow as spotted ideas, once per figures year", async () => {
    const result = await handler()(ctx("2026-12-05"));
    // Three companies pass the revenue floor; the OTC one cannot be followed, so two are listed.
    // One more company is turning up (inflection screen) without passing the pre-screen.
    expect(result).toEqual({ day: "2026-12-05", year: 2025, prescreened: 3, listed: 2, turning: 1, wrongIndustry: 0, lateOrWithdrawn: 0, recorded: 5, opened: 5 });

    const tickers = async (userId: string) => {
      const steps = await ideasRepository(db, userId).pipeline();
      const secs = await securityMasterRepository(db).findByIds(steps.map((s) => s.securityId));
      return steps.map((s) => secs.get(s.securityId)!.ticker).sort();
    };
    expect(await tickers(ALICE)).toEqual(["TOPX", "TRNX"]);
    expect(await tickers(BOB)).toEqual(["SECX", "TOPX", "TRNX"]);
    const [turn] = (await ideasRepository(db, ALICE).signals()).filter((s) => s.kind === "discovery_inflection");
    expect(turn).toMatchObject({ reference: "inflection:CY2025" });
    expect(turn!.summary).toContain("4 of 4 checks measured passed: revenue growth speeding up, operating margin widening, share count falling, insiders buying");
    expect(turn!.summary).toContain("Insiders bought about US$250k on market in the last 90 days");
    const [signal] = (await ideasRepository(db, BOB).signals()).filter((s) => s.summary.includes("Ranked 1 of 2"));
    expect(signal).toMatchObject({ kind: "discovery_prescreen", direction: "opportunity", reference: "prescreen:CY2025" });

    expect(await lastDiscoveryDay(db)).toBe(dateInTimeZone(new Date(), "Australia/Sydney"));
    // A second run in the same figures year adds nothing.
    expect(await handler(10, true)(ctx("2026-12-05"))).toMatchObject({ recorded: 0, opened: 0 });
  });
});
