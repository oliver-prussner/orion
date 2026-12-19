import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { universeRepository, type NewUniverseFigure } from "@/core/db/repositories/universe";
import { allUserIds } from "@/core/db/repositories/users";
import { followedSecurityIds, watchlistsRepository } from "@/core/db/repositories/watchlists";
import { rankUniverseHandler } from "@/core/jobs/handlers/rank-universe";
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
    ],
    at,
  );
  await universe.saveFigures([...figures("11", 1_000_000, "0.30"), ...figures("12", 1_000_000, "0.12"), ...figures("13", 1_000_000, "0.40"), ...figures("14", 10_000, "0.40")], at);
  // Alice already watches the second company.
  const second = await securityMasterRepository(db).ensure({ exchangeCode: "NYSE", ticker: "SECX", name: "Second Example Inc", type: "stock", currency: "USD" }, ALICE, "test");
  const list = await watchlistsRepository(db, ALICE).createWatchlist({ name: "Mine" });
  await watchlistsRepository(db, ALICE).addItem({ watchlistId: list.id, securityId: second.id });
});

const handler = () =>
  rankUniverseHandler({
    universe: universeRepository(db),
    users: () => allUserIds(db),
    ideasFor: (userId) => ideasRepository(db, userId),
    followed: (userId) => followedSecurityIds(db, userId),
    securities: securityMasterRepository(db),
  });

describe("rank-universe", () => {
  it("waits for the first Saturday of the month", async () => {
    expect(await handler()(ctx("2026-12-06"))).toMatchObject({ skipped: expect.stringContaining("first Saturday") });
  });

  it("opens the best listed companies each user does not follow as spotted ideas, once per figures year", async () => {
    const result = await handler()(ctx("2026-12-05"));
    // Three companies pass the revenue floor; the OTC one cannot be followed, so two are listed.
    expect(result).toEqual({ day: "2026-12-05", year: 2025, prescreened: 3, listed: 2, recorded: 3, opened: 3 });

    const tickers = async (userId: string) => {
      const steps = await ideasRepository(db, userId).pipeline();
      const secs = await securityMasterRepository(db).findByIds(steps.map((s) => s.securityId));
      return steps.map((s) => secs.get(s.securityId)!.ticker).sort();
    };
    expect(await tickers(ALICE)).toEqual(["TOPX"]);
    expect(await tickers(BOB)).toEqual(["SECX", "TOPX"]);
    const [signal] = (await ideasRepository(db, BOB).signals()).filter((s) => s.summary.includes("Ranked 1 of 2"));
    expect(signal).toMatchObject({ kind: "discovery_prescreen", direction: "opportunity", reference: "prescreen:CY2025" });

    // A second run in the same figures year adds nothing.
    expect(await handler()(ctx("2026-12-05"))).toMatchObject({ recorded: 0, opened: 0 });
  });
});
