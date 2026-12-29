import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { fxRatesRepository } from "@/core/db/repositories/fx-rates";
import { pricesRepository } from "@/core/db/repositories/prices";
import { FOREIGN_SHARE_LABEL, plainDate, toDecimal } from "@/core/finance";
import type { FinancialStatement } from "@/core/marketdata";
import { loadPriceChecks, priceCheckLine } from "@/core/research/price-check";
import { createTestDatabase } from "./test-database";

// Made-up companies and figures, in millions: profit 100, operating cash 150, investment 30, 50m shares.
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const at = { provider: "test", licence: "personal" as const, retrievedAt: new Date("2026-12-31T00:00:00Z") };

async function company(ticker: string, options: { accounts?: boolean; yearEnd?: { close: string; adjusted: string } | null; sharesLabel?: string } = {}): Promise<string> {
  const row = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, $1, $1 || ' Inc (made-up)', 'stock', 'USD' from exchanges where code = 'NYSE' returning id`, [ticker]);
  const id = row.rows[0]!.id;
  const bar = (date: string, close: string, adjusted: string) => ({ date: plainDate(date), open: null, high: null, low: null, close: toDecimal(close), adjustedClose: toDecimal(adjusted), volume: null, currency: "USD" as const });
  const yearEnd = options.yearEnd === undefined ? { close: "30", adjusted: "29.5" } : options.yearEnd;
  await pricesRepository(db).upsert(id, [...(yearEnd ? [bar("2026-01-02", yearEnd.close, yearEnd.adjusted)] : []), bar("2026-12-30", "40", "40")], at);
  if (options.accounts !== false) {
    const line = (code: string, value: string) => ({ label: code, code, value: toDecimal(value) });
    const base = { fiscalPeriod: "FY2025", periodStart: plainDate("2025-01-01"), accountingStandard: "us_gaap" as const, periodEnd: plainDate("2025-12-31"), periodLength: "annual" as const, currency: "USD" as const, unit: toDecimal(1_000_000) };
    const statements: FinancialStatement[] = [
      { ...base, type: "income", lineItems: [line("net_income", "100"), { ...line("diluted_shares", "50"), label: options.sharesLabel ?? "diluted_shares" }] },
      { ...base, type: "cash_flow", lineItems: [line("operating_cash_flow", "150"), line("capital_expenditure", "30")] },
    ];
    await financialStatementsRepository(db).upsert(id, statements, at);
  }
  return id;
}
const line = async (id: string) => priceCheckLine((await loadPriceChecks(db, [id])).get(id));

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
});

describe("price check on found companies", () => {
  it("sets the latest price against last year's profit and cash", async () => {
    // 40 x 50m = 2,000m: 20 times 100m, and (150m - 30m) is 6.0% of it.
    expect(await line(await company("PCA"))).toBe("Priced at 20 times its FY2025 profit, and it made 6.0% of its price in spare cash.");
  });

  it("gives no figure when the shares were split since the accounts, seen in the adjusted price or the recorded split", async () => {
    const priced = await company("PCB", { yearEnd: { close: "80", adjusted: "40" } });
    expect(await line(priced)).toContain("split since");
    const recorded = await company("PCC");
    await corporateActionsRepository(db).upsert(recorded, [{ type: "split", exDate: plainDate("2026-06-01"), from: toDecimal(1), to: toDecimal(2) }], at);
    expect(await line(recorded)).toContain("split since");
  });

  it("gives no figure when the accounts count a foreign company's ordinary shares", async () => {
    expect(await line(await company("PCJ", { sharesLabel: FOREIGN_SHARE_LABEL }))).toContain("may stand for several ordinary shares");
  });

  it("turns an Australian price into the currency of a report copied from the company, and leaves other shares alone", async () => {
    const foreign = async (ticker: string, exchange: string, price: "AUD" | "USD", provider: "company-report" | "sec-edgar") => {
      const row = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, $1, $1 || ' Ltd (made-up)', 'stock', $3 from exchanges where code = $2 returning id`, [ticker, exchange, price]);
      const id = row.rows[0]!.id;
      const bar = (date: string, close: string) => ({ date: plainDate(date), open: null, high: null, low: null, close: toDecimal(close), adjustedClose: toDecimal(close), volume: null, currency: price });
      await pricesRepository(db).upsert(id, [bar("2026-01-02", "40"), bar("2026-12-30", "40")], at);
      const line = (code: string, value: string) => ({ label: code, code, value: toDecimal(value) });
      const base = { fiscalPeriod: "FY2025", periodStart: plainDate("2025-01-01"), accountingStandard: "ifrs" as const, periodEnd: plainDate("2025-12-31"), periodLength: "annual" as const, currency: "NZD" as const, unit: toDecimal(1) };
      await financialStatementsRepository(db).upsert(
        id,
        [
          { ...base, type: "income", lineItems: [line("net_income", "100"), line("diluted_shares", "50")] },
          { ...base, type: "cash_flow", lineItems: [line("operating_cash_flow", "150"), line("capital_expenditure", "30")] },
        ],
        { ...at, provider },
      );
      return id;
    };
    const own = await foreign("PCF", "ASX", "AUD", "company-report");
    const rate = (date: string) => fxRatesRepository(db).upsert([{ base: "AUD", quote: "NZD", date: plainDate(date), rate: toDecimal("1.25") }], at);
    await rate("2026-12-01");
    expect(await line(own)).toContain("no recent exchange rate from AUD to NZD");
    await rate("2026-12-29");
    // A$40 at 1.25 = NZ$50; x 50 shares = 2,500: 25 times 100, and 120 is 4.8% of it.
    expect(await line(own)).toBe("Priced at 25 times its FY2025 profit, and it made 4.8% of its price in spare cash.");
    expect(await line(await foreign("PCG", "ASX", "AUD", "sec-edgar"))).toContain("one traded share may not equal one share");
    expect(await line(await foreign("PCH", "NYSE", "USD", "sec-edgar"))).toContain("one traded share may not equal one share");
  });

  it("says what is still missing", async () => {
    expect(await line(await company("PCD", { accounts: false }))).toBe("How dear it is: not known yet. Orion has no accounts for it yet.");
    expect(await line(await company("PCE", { yearEnd: null }))).toContain("can't tell yet whether its shares were split");
    expect(priceCheckLine({ missing: "Its price arrives overnight." })).toContain("arrives overnight");
  });
});
