import { beforeEach, describe, expect, it } from "vitest";
import { universeRepository } from "@/core/db/repositories/universe";
import { plainDate, toDecimal } from "@/core/finance";
import { loadMarketScan } from "@/modules/research/services/market-scan";
import { createTestDatabase } from "./test-database";

// Made-up filers and figures.
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const at = new Date("2026-12-24T00:00:00Z");
const today = plainDate("2026-12-29");
const criteria = [{ field: "net_margin", operator: "at_least" as const, threshold: toDecimal("0.05") }];

beforeEach(async () => {
  ({ db } = await createTestDatabase());
  const repo = universeRepository(db);
  await repo.ensureCompanies([{ cik: "1", name: "Example Widgets Inc." }, { cik: "2", name: "Example Auto Loan Trust 2025-1" }], at);
  await repo.saveFigures(
    ["1", "2"].flatMap((cik) => [
      { cik, metric: "revenue", concept: "Revenues", period: "CY2025", periodEnd: "2025-12-31", value: "100", accession: `${cik}-1` },
      { cik, metric: "net_income", concept: "NetIncomeLoss", period: "CY2025", periodEnd: "2025-12-31", value: "10", accession: `${cik}-1` },
    ]),
    at,
  );
});

describe("market scan", () => {
  it("shows every filer, and says so, while no tickers are stored", async () => {
    const scan = await loadMarketScan(db, today, criteria);
    expect(scan).toMatchObject({ companyCount: 2, unlistedCount: null });
    expect(scan.rows).toHaveLength(2);
  });

  it("leaves out filers that do not trade on NASDAQ or NYSE once tickers are stored", async () => {
    await universeRepository(db).saveCompanies([{ cik: "1", name: "Example Widgets Inc.", ticker: "EXW", exchange: "Nasdaq" }], at);
    const scan = await loadMarketScan(db, today, criteria);
    expect(scan).toMatchObject({ companyCount: 1, unlistedCount: 1 });
    expect(scan.rows.map((r) => r.company.ticker)).toEqual(["EXW"]);
  });
});
