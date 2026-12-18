import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ProviderError } from "../errors";
import { InMemoryRawResponseStore } from "../raw-store";
import { parseSecCompanyFacts, parseSecCompanyTickers, SecEdgarProvider, secTicker } from "./sec-edgar";

// Recorded from SEC EDGAR on 2026-12-16 (GitHub Actions run of the provider
// evaluation): Coca-Cola's company facts, cut to the concepts Orion reads and to
// 10-K facts filed from 2025. Re-recorded the same day with the extra lines
// read for valuation and ratios (issue #38). SEC data is public domain.
const recorded = readFileSync(new URL("./fixtures/sec-companyfacts-ko-excerpt.json", import.meta.url), "utf8");

function values(statement: { lineItems: readonly { code: string | null; value: { toString(): string } }[] } | undefined) {
  return Object.fromEntries((statement?.lineItems ?? []).map((item) => [item.code, item.value.toString()]));
}

describe("parseSecCompanyFacts", () => {
  const statements = parseSecCompanyFacts({ body: recorded });
  const fy2025 = (type: string) => statements.find((s) => s.type === type && s.periodEnd === "2025-12-31");

  it("builds FY2025 statements matching Coca-Cola's results release", () => {
    // Release (10 Feb 2026): net revenues $47.9 billion, cash flow from operations $7.4 billion.
    const income = fy2025("income");
    expect(income).toMatchObject({ fiscalPeriod: "FY2025", periodStart: "2025-01-01", currency: "USD" });
    expect(income?.unit.toString()).toBe("1");
    expect(values(income)).toEqual({
      revenue: "47941000000",
      cost_of_revenue: "18397000000",
      operating_income: "13762000000",
      interest_expense: "1654000000",
      pretax_income: "15998000000",
      income_tax: "2861000000",
      net_income: "13107000000",
      diluted_shares: "4313000000",
    });
    expect(income).toMatchObject({ periodLength: "annual", accountingStandard: "us_gaap" });
    expect(values(fy2025("cash_flow"))).toEqual({
      operating_cash_flow: "7408000000",
      depreciation_amortization: "1050000000",
      capital_expenditure: "2112000000",
      dividends_paid: "8779000000",
    });
  });

  it("prefers equity attributable to shareholders and leaves untagged lines out", () => {
    const balance = fy2025("balance_sheet");
    expect(balance).toMatchObject({ periodStart: "2025-12-31", periodEnd: "2025-12-31" });
    // Coca-Cola does not tag total liabilities, so none is invented.
    expect(values(balance)).toEqual({
      cash: "10270000000",
      current_assets: "31044000000",
      total_assets: "104816000000",
      current_liabilities: "21281000000",
      current_debt: "3373000000",
      long_term_debt: "42119000000",
      shareholders_equity: "32169000000",
    });
  });

  it("adds current maturities, commercial paper and other short-term borrowings into current debt", () => {
    // 10-K balance sheet: current maturities 1,822 + commercial paper 1,495 + other short-term borrowings 56 ($ millions).
    expect(values(fy2025("balance_sheet")).current_debt).toBe(String(1_822_000_000 + 1_495_000_000 + 56_000_000));
  });

  it("labels comparative years and orders statements by period", () => {
    const incomePeriods = statements.filter((s) => s.type === "income").map((s) => [s.fiscalPeriod, s.periodEnd]);
    expect(incomePeriods).toEqual([
      ["FY2022", "2022-12-31"],
      ["FY2023", "2023-12-31"],
      ["FY2024", "2024-12-31"],
      ["FY2025", "2025-12-31"],
    ]);
  });

  it("rejects a response of the wrong shape", () => {
    expect(() => parseSecCompanyFacts({ body: '{"message":"Not found"}' })).toThrow(ProviderError);
  });
});

describe("SecEdgarProvider", () => {
  it("sends the configured User-Agent and stores the raw response", async () => {
    const seen: { url: string; userAgent: string | null }[] = [];
    const store = new InMemoryRawResponseStore();
    const sec = new SecEdgarProvider({
      store,
      userAgent: "Orion test",
      fetchImpl: async (url, init) => {
        seen.push({ url, userAgent: new Headers(init?.headers).get("user-agent") });
        return new Response(recorded, { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    const result = await sec.getFinancialStatements({ provider: "sec-edgar", symbol: "21344" });
    expect(seen).toEqual([{ url: "https://data.sec.gov/api/xbrl/companyfacts/CIK0000021344.json", userAgent: "Orion test" }]);
    expect(result.licence).toBe("public");
    expect(store.entries[0]?.requestKey).toBe("companyfacts/0000021344");
  });

  it("refuses symbols that are not CIKs", async () => {
    const sec = new SecEdgarProvider({ store: new InMemoryRawResponseStore(), userAgent: "Orion test", fetchImpl: async () => new Response("") });
    await expect(sec.getFinancialStatements({ provider: "sec-edgar", symbol: "KO" })).rejects.toMatchObject({ kind: "unsupported" });
  });
});

describe("SEC company tickers", () => {
  const tickers = readFileSync(new URL("./fixtures/sec-company-tickers-excerpt.json", import.meta.url), "utf8");

  it("maps tickers to CIKs, keeping the first listing of a ticker", () => {
    const map = parseSecCompanyTickers({ body: tickers });
    expect(map.get("AAPL")).toBe("320193");
    expect(map.get("BRK-B")).toBe("1067983");
    expect(map.get("KO")).toBe("21344");
    expect(map.get(secTicker("brk.b"))).toBe("1067983");
    expect(() => parseSecCompanyTickers({ body: "[]" })).toThrow(ProviderError);
    expect(() => parseSecCompanyTickers({ body: "<html>" })).toThrow(ProviderError);
  });

  it("fetches the list once a week with the User-Agent", async () => {
    let calls = 0;
    const store = new InMemoryRawResponseStore();
    const sec = new SecEdgarProvider({
      store,
      userAgent: "Orion test",
      fetchImpl: async (url, init) => {
        calls++;
        expect(url).toBe("https://www.sec.gov/files/company_tickers.json");
        expect(new Headers(init?.headers).get("user-agent")).toBe("Orion test");
        return new Response(tickers, { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    expect((await sec.getCikByTicker()).data.get("MSFT")).toBe("789019");
    await sec.getCikByTicker();
    expect(calls).toBe(1);
  });
});
