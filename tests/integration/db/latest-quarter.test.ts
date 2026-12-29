import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { plainDate, toDecimal } from "@/core/finance";
import type { FinancialStatement } from "@/core/marketdata";
import { lastFourLine, latestQuarterLine, loadLatestQuarters, profitKept } from "@/core/research/latest-quarter";
import { createTestDatabase } from "./test-database";

// Made-up companies and figures.
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const DAY = plainDate("2026-12-30");

async function company(ticker: string, quarters: readonly [start: string, end: string, revenue: string, operating: string][]): Promise<string> {
  const row = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, $1, 'Made-up', 'stock', 'USD' from exchanges where code = 'NYSE' returning id`, [ticker]);
  const id = row.rows[0]!.id;
  const statements = quarters.map(([start, end, revenue, operating]): FinancialStatement => ({
    type: "income",
    fiscalPeriod: `Quarter to ${end}`,
    periodStart: plainDate(start),
    periodEnd: plainDate(end),
    periodLength: end.endsWith("12-31") ? "annual" : "quarter",
    accountingStandard: "us_gaap",
    currency: "USD",
    unit: toDecimal(1),
    lineItems: [
      { label: "Revenue", code: "revenue", value: toDecimal(revenue) },
      { label: "Operating income", code: "operating_income", value: toDecimal(operating) },
    ],
  }));
  await financialStatementsRepository(db).upsert(id, statements, { provider: "sec-edgar", licence: "public", retrievedAt: new Date("2026-12-29T00:00:00Z") });
  return id;
}
const line = async (id: string) => latestQuarterLine((await loadLatestQuarters(db, [id], DAY)).get(id));

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
});

describe("the newest quarter of a found company", () => {
  const before = [["2025-04-01", "2025-06-30", "100", "10"], ["2025-07-01", "2025-09-30", "100", "10"]] as [string, string, string, string][];

  it("compares it with a year earlier and says when it turned", async () => {
    // Growth 20% then 5%; margin 10% to 4%.
    const id = await company("LQA", [...before, ["2026-04-01", "2026-06-30", "120", "12"], ["2026-07-01", "2026-09-30", "105", "4.2"]]);
    expect(await line(id)).toBe("Newest quarter (to 2026-09-30): sales up 5% on a year earlier, with its operating margin down 6 points. It is slowing down.");
  });

  it("gives the figures without a verdict when it did not turn", async () => {
    const id = await company("LQB", [...before, ["2026-04-01", "2026-06-30", "120", "12"], ["2026-07-01", "2026-09-30", "118", "11.8"]]);
    expect(await line(id)).toBe("Newest quarter (to 2026-09-30): sales up 18% on a year earlier, with its operating margin unchanged.");
  });

  it("says nothing about an old quarter, one with no year before it, or a company without quarters", async () => {
    expect(await line(await company("LQC", before))).toBeNull();
    expect(await line(await company("LQD", [["2026-07-01", "2026-09-30", "118", "11.8"]]))).toBeNull();
    expect(await line(await company("LQE", []))).toBeNull();
  });

  it("compares its last four quarters with its last full year (D-114)", async () => {
    // Fourth quarter: 400 - 300 = 100 sales, 40 - 30 = 10 profit. Last four: 100 + 100 + 80 + 80 = 360 and 10 + 10 + 2 + 2 = 24.
    const year = [["2025-01-01", "2025-03-31", "100", "10"], ...before, ["2025-01-01", "2025-12-31", "400", "40"]] as typeof before;
    const id = await company("LQF", [...year, ["2026-01-01", "2026-03-31", "100", "10"], ["2026-04-01", "2026-06-30", "80", "2"], ["2026-07-01", "2026-09-30", "80", "2"]]);
    const loss = await company("LQG", [...year, ["2026-01-01", "2026-03-31", "100", "10"], ["2026-04-01", "2026-06-30", "101", "-20"], ["2026-07-01", "2026-09-30", "100", "-20"]]);
    const found = await loadLatestQuarters(db, [id, loss], DAY);
    expect(lastFourLine(found.get(id))).toBe("Its last four quarters against Quarter to 2025-12-31: sales down 10% and operating profit down 40%.");
    expect(profitKept(found.get(id)).toString()).toBe("0.6");
    expect(lastFourLine(found.get(loss))).toBe("Its last four quarters against Quarter to 2025-12-31: sales level and an operating loss instead of a profit.");
    expect(profitKept(found.get(loss)).toString()).toBe("0");
    expect(lastFourLine(undefined)).toBeNull();
    expect(profitKept(undefined).toString()).toBe("1");
  });
});
