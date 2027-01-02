import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { universeRepository } from "@/core/db/repositories/universe";
import { parseSecTrailing } from "@/core/marketdata";
import { isSameName } from "@/core/research/renamed-looks";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies and figures only.
const ALICE = "00000000-0000-4000-8000-0000000f7801";
const NOW = new Date("2027-01-20T01:00:00Z");

type Row = [tag: string, millions: number, end: string, start?: string];
const M = 1_000_000;
const REPORTS = {
  year: { accn: "0000000021-26-000001", form: "10-K", fy: 2025, fp: "FY", filed: "2026-02-20" },
  before: { accn: "0000000021-25-000003", form: "10-Q", fy: 2025, fp: "Q3", filed: "2025-11-04" },
  now: { accn: "0000000021-26-000003", form: "10-Q", fy: 2026, fp: "Q3", filed: "2026-11-04" },
};
const PRETAX = "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest";
const YEAR = "2025-12-31";
const DAY = "2026-09-30";
const rows: Record<keyof typeof REPORTS, Row[]> = {
  year: [
    ["Revenues", 400, YEAR, "2025-01-01"],
    ["Revenues", 360, "2024-12-31", "2024-01-01"],
    ["OperatingIncomeLoss", 40, YEAR, "2025-01-01"],
    ["OperatingIncomeLoss", 30, "2024-12-31", "2024-01-01"],
    ["NetCashProvidedByUsedInOperatingActivities", 60, YEAR, "2025-01-01"],
    ["PaymentsToAcquirePropertyPlantAndEquipment", 20, YEAR, "2025-01-01"],
    ["DepreciationDepletionAndAmortization", 16, YEAR, "2025-01-01"],
    ["ShareBasedCompensation", 8, YEAR, "2025-01-01"],
    ["InterestExpense", 5, YEAR, "2025-01-01"],
    ["Assets", 500, YEAR],
  ],
  before: [
    ["Revenues", 290, "2025-09-30", "2025-01-01"],
    ["OperatingIncomeLoss", 28, "2025-09-30", "2025-01-01"],
    ["NetCashProvidedByUsedInOperatingActivities", 41, "2025-09-30", "2025-01-01"],
  ],
  now: [
    ["Revenues", 330, DAY, "2026-01-01"],
    // Restated since: a business was sold.
    ["Revenues", 250, "2025-09-30", "2025-01-01"],
    ["Revenues", 112, DAY, "2026-07-01"],
    ["OperatingIncomeLoss", 35, DAY, "2026-01-01"],
    ["NetCashProvidedByUsedInOperatingActivitiesContinuingOperations", 50, DAY, "2026-01-01"],
    ["PaymentsToAcquirePropertyPlantAndEquipment", 18, DAY, "2026-01-01"],
    ["PaymentsToAcquirePropertyPlantAndEquipment", 14, "2025-09-30", "2025-01-01"],
    ["ShareBasedCompensation", 7, DAY, "2026-01-01"],
    ["ShareBasedCompensation", 6, "2025-09-30", "2025-01-01"],
    ["InterestExpense", 6, DAY, "2026-01-01"],
    ["InterestExpense", 4, "2025-09-30", "2025-01-01"],
    ["Assets", 520, DAY],
    ["AssetsCurrent", 200, DAY],
    ["CashAndCashEquivalentsAtCarryingValue", 70, DAY],
    ["LongTermDebtNoncurrent", 20, DAY],
    ["FinanceLeaseLiabilityNoncurrent", 3, DAY],
    ["OperatingLeaseLiabilityNoncurrent", 11, DAY],
    ["OperatingLeaseLiabilityCurrent", 2, DAY],
  ],
};
function companyFacts(more: { covers?: [shares: number, on: string, report: keyof typeof REPORTS][]; gaap?: typeof rows } = {}): string {
  const gaap: Record<string, { units: { USD: unknown[] } }> = {};
  for (const [report, list] of Object.entries(more.gaap ?? rows) as [keyof typeof REPORTS, Row[]][]) {
    for (const [tag, value, end, start] of list) (gaap[tag] ??= { units: { USD: [] } }).units.USD.push({ ...REPORTS[report], ...(start ? { start } : {}), end, val: value * M });
  }
  const covers = more.covers ?? [[30 * M, "2025-10-28", "before"], [33 * M, "2026-10-27", "now"]];
  return JSON.stringify({ cik: 21, entityName: "Sheet Example Inc", facts: { "us-gaap": gaap, dei: { EntityCommonStockSharesOutstanding: { units: { shares: covers.map(([val, end, report]) => ({ ...REPORTS[report], end, val })) } } } } });
}

describe("twelve months from company facts (D-178)", () => {
  const facts = parseSecTrailing(companyFacts())!;
  const at = (code: string) => facts.lines.get(code)?.value.dividedBy(M).toString();

  it("adds this year so far to the last full year, less the same months as first reported", () => {
    expect(facts).toMatchObject({ balanceDay: DAY, from: "2025-10-01", restated: true, report: { form: "10-Q", filedOn: "2026-11-04" } });
    // 400 + 330 - 290, not the restated 250; 40 + 35 - 28; 60 + 50 - 41 across a changed tag; 20 + 18 - 14.
    expect([at("revenue"), at("operating_income"), at("operating_cash_flow"), at("capital_expenditure")]).toEqual(["440", "47", "69", "24"]);
    expect(facts.sharePay!.dividedBy(M).toString()).toBe("9");
    expect(facts.operatingLeases!.dividedBy(M).toString()).toBe("13");
  });

  it("leaves a line out when a piece of it is missing", () => {
    expect(at("depreciation_amortization")).toBeUndefined();
  });

  it("joins two tags for one line only when they once gave the same amount (made up)", () => {
    const joined = parseSecTrailing(companyFacts({ gaap: {
      year: [...rows.year, ["PaymentsToAcquireProductiveAssets", 20, YEAR, "2025-01-01"]],
      before: rows.before,
      now: [...rows.now.filter(([tag]) => tag !== "PaymentsToAcquirePropertyPlantAndEquipment"), ["PaymentsToAcquireProductiveAssets", 18, DAY, "2026-01-01"], ["PaymentsToAcquireProductiveAssets", 14, "2025-09-30", "2025-01-01"]],
    } }))!;
    expect(joined.lines.get("capital_expenditure")!.value.dividedBy(M).toString()).toBe("24");
    const apart = parseSecTrailing(companyFacts({ gaap: { year: [...rows.year, ["DepreciationAndAmortization", 9, "2024-12-31", "2024-01-01"], ["DepreciationDepletionAndAmortization", 15, "2024-12-31", "2024-01-01"]], before: rows.before, now: [...rows.now, ["DepreciationAndAmortization", 12, DAY, "2026-01-01"], ["DepreciationAndAmortization", 11, "2025-09-30", "2025-01-01"]] } }))!;
    expect(apart.lines.has("depreciation_amortization")).toBe(false);
  });

  it("takes a write-down in this year only, and works out the profit before tax when the tag holds something else (made up)", () => {
    const odd = parseSecTrailing(companyFacts({ gaap: {
      year: [...rows.year, ["NetIncomeLoss", 20, YEAR, "2025-01-01"], ["IncomeTaxExpenseBenefit", 6, YEAR, "2025-01-01"], [PRETAX, 26, YEAR, "2025-01-01"]],
      before: [...rows.before, ["NetIncomeLoss", 15, "2025-09-30", "2025-01-01"], ["IncomeTaxExpenseBenefit", 4, "2025-09-30", "2025-01-01"], [PRETAX, 80, "2025-09-30", "2025-01-01"]],
      now: [...rows.now, ["NetIncomeLoss", -60, DAY, "2026-01-01"], ["IncomeTaxExpenseBenefit", 3, DAY, "2026-01-01"], [PRETAX, 95, DAY, "2026-01-01"], ["GoodwillImpairmentLoss", 73, DAY, "2026-01-01"]],
    } }))!;
    // 20 - 60 - 15 after tax, 6 + 3 - 4 of tax; the tag would say 41.
    expect(["pretax_income", "impairment"].map((c) => odd.lines.get(c)!.value.dividedBy(M).toString())).toEqual(["-50", "73"]);
  });

  it("gives what it knows of interest and short loans, and says what it is (made up)", () => {
    const without = { ...rows, year: rows.year.filter(([t]) => t !== "InterestExpense"), now: rows.now.filter(([t]) => t !== "InterestExpense") };
    const facts = parseSecTrailing(companyFacts({ gaap: { ...without, year: [...without.year, ["InterestIncomeExpenseNonoperatingNet", -5, YEAR, "2025-01-01"]], before: [...rows.before, ["InterestIncomeExpenseNonoperatingNet", -4, "2025-09-30", "2025-01-01"]], now: [...without.now, ["InterestIncomeExpenseNonoperatingNet", -6, DAY, "2026-01-01"], ["ShortTermBorrowings", 9, DAY]] } }))!;
    expect([facts.interestIs, facts.lines.get("interest_expense")!.value.dividedBy(M).toString()]).toEqual(["net", "7"]);
    expect(facts.lines.has("current_debt") ? facts.lines.get("current_debt")!.value.dividedBy(M).toString() : facts.shortLoans!.dividedBy(M).toString()).toBe("9");
  });

  it("reads a bank's sales, and a property trust's purchases, by their own lines (made up)", () => {
    const over = (tag: string, year: number, before: number, now: number): typeof rows => ({ year: [[tag, year, YEAR, "2025-01-01"]], before: [[tag, before, "2025-09-30", "2025-01-01"]], now: [[tag, now, DAY, "2026-01-01"]] });
    const join = (...parts: (typeof rows)[]) => ({ year: parts.flatMap((p) => p.year), before: parts.flatMap((p) => p.before), now: parts.flatMap((p) => p.now) });
    const only = (...now: Row[]) => ({ year: [], before: [], now });
    const bank = parseSecTrailing(companyFacts({ gaap: join(rows, over("InterestIncomeExpenseNet", 100, 70, 80), over("NoninterestIncome", 30, 20, 24), only(["Deposits", 400, DAY], ["PreferredStockValue", 6, DAY], ["MinorityInterest", 2, DAY])) }))!;
    // 110 kept of the interest and 34 of fees; the tag for sales says 440.
    expect([bank.deposits, bank.lines.get("revenue")!.value, bank.years[0]!.lines.get("revenue")!.value, bank.otherClaims].map((v) => v!.dividedBy(M).toString())).toEqual(["400", "144", "130", "8"]);
    expect(bank.years[1]!.lines.has("revenue")).toBe(false);
    // Redeemable preferred shares only the balance sheet's sum shows, beside the ordinary preferred shares inside equity (D-198).
    const between = parseSecTrailing(companyFacts({ gaap: join(rows, only(["Liabilities", 300, DAY], ["StockholdersEquity", 90, DAY], ["PreferredStockValue", 6, DAY])) }))!;
    const assets = between.lines.get("total_assets")!.value.dividedBy(M);
    expect(between.otherClaims!.dividedBy(M).toString()).toBe(assets.minus(300 + 90 - 6).toString());
    const trust = parseSecTrailing(companyFacts({ gaap: join(rows, over("PaymentsToAcquireCommercialRealEstate", 90, 60, 75), only(["RealEstateInvestmentPropertyNet", 450, DAY])) }))!;
    expect([trust.deposits, trust.propertyTrust!.bought!.dividedBy(M).toString()]).toEqual([null, "105"]);
    expect(facts.propertyTrust).toBeNull();
  });

  it("uses the year itself after an annual report, and gives no twelve months without one", () => {
    const year = parseSecTrailing(companyFacts({ gaap: { ...rows, now: [], before: [] } }))!;
    expect([year.from, year.lines.get("revenue")!.value.dividedBy(M).toString(), year.restated]).toEqual(["2025-01-01", "400", false]);
    const young = parseSecTrailing(companyFacts({ gaap: { ...rows, year: [], before: [] } }))!;
    expect([young.from, young.lines.has("revenue"), young.lines.get("cash")!.value.dividedBy(M).toString()]).toEqual([null, false, "70"]);
    expect(parseSecTrailing(JSON.stringify({ cik: 21, entityName: "Abroad Example", facts: { "ifrs-full": {} } }))).toBeNull();
  });

  it("reads a foreign company under international rules in its own currency, and never takes silence for no loans", () => {
    const on = { accn: "0000000022-26-000001", form: "20-F", fy: 2025, fp: "FY", filed: "2026-03-01", end: YEAR };
    const over = { ...on, start: "2025-01-01" };
    const eur = (...facts: unknown[]) => ({ units: { EUR: facts } });
    const body = (more: object) => JSON.stringify({ cik: 22, entityName: "Abroad Example", facts: { "ifrs-full": { Assets: { units: { EUR: [{ ...on, val: 900 * M }, { ...on, end: "2024-12-31", val: 800 * M }], USD: [{ ...on, val: 990 * M }] } }, CurrentAssets: eur({ ...on, val: 300 * M }), CurrentLiabilities: eur({ ...on, val: 100 * M }), Revenue: eur({ ...over, val: 500 * M }), ProfitLossFromOperatingActivities: eur({ ...over, val: 50 * M }), CashFlowsFromUsedInOperatingActivities: eur({ ...over, val: 70 * M }), LeaseLiabilities: eur({ ...on, val: 12 * M }), ...more } } });
    const abroad = parseSecTrailing(body({ LongtermBorrowings: eur({ ...on, val: 40 * M }) }))!;
    expect([abroad.currency, abroad.international, abroad.from, ...["revenue", "operating_income", "long_term_debt"].map((c) => abroad.lines.get(c)!.value.dividedBy(M).toString()), abroad.operatingLeases!.dividedBy(M).toString(), abroad.years.length]).toEqual(["EUR", true, "2025-01-01", "500", "50", "40", "12", 1]);
    expect(parseSecTrailing(body({}))!.lines.has("long_term_debt")).toBe(false);
    const spelled = parseSecTrailing(body({ FinanceCosts: eur({ ...over, val: 26 * M }), CashAndCashEquivalents: eur({ ...on, val: 30 * M }), CurrentInvestments: eur({ ...on, val: 42 * M }), AdjustmentsForDepreciationExpense: eur({ ...over, val: 8 * M }), AdjustmentsForAmortisationExpense: eur({ ...over, val: 2 * M }) }))!;
    expect([spelled.interestIs, ...["short_term_investments", "depreciation_amortization"].map((c) => spelled.lines.get(c)!.value.dividedBy(M).toString())]).toEqual(["allFinanceCosts", "42", "10"]);
  });
});

describe("names", () => {
  it("knows a company by its name without legal words, not by one shared word", () => {
    expect(isSameName("Helio Example", "HELIO EXAMPLE SOLUTIONS GROUP INC")).toBe(true);
    expect(isSameName("Carvex", "Carvex, Inc.")).toBe(true);
    expect(isSameName("Helio", "Helio Example Inc")).toBe(false);
    expect(isSameName("The Group Inc", "Holdings Corp")).toBe(false);
  });
});

describe("the tools", () => {
  let client: PGlite;
  let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
  let body: string;
  let asked: string[];
  const call = (name: string, input: unknown) => runTool(ORION_TOOLS.find((t) => t.name === name)!, { db, userId: ALICE, origin: "https://orion.example", now: NOW }, input);
  const filings = [["8-K", "2026-12-01", "2026-12-01", "sale.htm", "3.02"], ["10-Q", "2026-11-04", DAY, "q3.htm", ""]] as const;
  const list = { cik: "21", name: "Sheet Example Inc", formerNames: [{ name: "Old Example Corp", to: "2026-08-01T00:00:00.000Z" }, { name: "Older Example Corp", to: "2014-08-01T00:00:00.000Z" }], filings: { recent: { accessionNumber: ["0000000021-26-000009", REPORTS.now.accn], form: filings.map((f) => f[0]), filingDate: filings.map((f) => f[1]), reportDate: filings.map((f) => f[2]), primaryDocument: filings.map((f) => f[3]), items: filings.map((f) => f[4]), primaryDocDescription: ["", ""] } } };
  const byClass = `<xbrl><unit id="s"><measure>shares</measure></unit>${["A", "B"].map((c, i) => `<context id="${c}"><entity><segment><xbrldi:explicitMember dimension="x">us-gaap:CommonClass${c}Member</xbrldi:explicitMember></segment></entity><period><instant>2026-10-27</instant></period></context><dei:EntityCommonStockSharesOutstanding contextRef="${c}" unitRef="s">${(i + 1) * 20 * M}</dei:EntityCommonStockSharesOutstanding>`).join("")}<context id="D"><entity></entity><period><instant>${DAY}</instant></period></context><unit id="u"><measure>iso4217:USD</measure></unit><shex:SeniorNotesNet contextRef="D" unitRef="u">${90 * M}</shex:SeniorNotesNet></xbrl>`;

  beforeAll(async () => {
    ({ client, db } = await createTestDatabase());
    await createUser(client, ALICE, "alice-fact-sheet@example.com");
    await universeRepository(db).saveCompanies([{ cik: "21", name: "Sheet Example Inc", ticker: "SHEX", exchange: "NYSE" }], new Date("2026-12-01T00:00:00Z"));
  }, 60_000);
  beforeEach(() => {
    body = companyFacts();
    asked = [];
    vi.stubEnv("SEC_USER_AGENT", "Test test@example.com");
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url.slice(url.lastIndexOf("/") + 1));
      if (url.includes("/submissions/")) return new Response(JSON.stringify(list));
      if (url.includes("/companyfacts/")) return new Response(body);
      return url.endsWith("q3_htm.xml") ? new Response(byClass) : new Response("", { status: 404 });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("gives one short sheet a company, each figure with its filing date", async () => {
    const r = await call("get_us_fact_sheets", { securities: ["NYSE:SHEX", "ASX:ZZQ"] });
    expect(r).toMatchObject({
      ok: true,
      result: {
        companies: [
          {
            security: "NYSE:SHEX",
            newestReport: expect.stringContaining("10-Q to 2026-09-30, filed 2026-11-04"),
            shares: { millions: "33.000", on: "2026-10-27", yearBefore: "30.000 on 2025-10-28" },
            // 7 of interest on 20 of debt is too much for it to be all.
            balance: { cash: "70.0", debt: null, partOfDebtFound: "20.0", debtMayBeMissing: true, loansInTheReport: ["Senior notes net: 90.0"], financeLeases: "3.0", operatingLeases: "13.0", outsideOwnersAndPreferred: null },
            lastTwelveMonths: { sales: "440.0", operatingProfit: "47.0", depreciation: null, cashFromOperations: "69.0", capitalSpending: "24.0", freeCashFlow: "45.0", sharePay: "9.0", restated: true },
            years: [{ to: YEAR, filed: "2026-02-20", operatingProfit: "40.0" }, { to: "2024-12-31", operatingProfit: "30.0" }],
            filedSince: ["2026-12-01 8-K: issued shares privately"],
          },
          { security: "ASX:ZZQ", problem: expect.stringContaining("US filers") },
        ],
      },
    });
    expect(asked).toHaveLength(3);
  });

  it("adds up share classes from the report itself when the company facts leave them out", async () => {
    body = companyFacts({ covers: [[10 * M, "2024-10-27", "before"]] });
    const r = await call("get_us_fact_sheets", { securities: ["NYSE:SHEX"] });
    expect(r).toMatchObject({ result: { companies: [{ shares: { millions: "60.000", byClass: ["Common class A: 20.000", "Common class B: 40.000"] } }] } });
    expect(asked).toContain("q3_htm.xml");
  });

  it("does not take profit before tax for operating profit, nor a sold business's write-down for this one's (made up)", async () => {
    const all = (v: number, tag: string): Row => [tag, v, YEAR, "2025-01-01"];
    body = companyFacts({ gaap: { ...rows, year: [...rows.year, all(40, PRETAX), all(900, "GoodwillImpairmentLoss"), all(7, "AssetImpairmentCharges"), ["InterestExpense", 6, "2024-12-31", "2024-01-01"], [PRETAX, 55, "2024-12-31", "2024-01-01"]], before: [...rows.before, [PRETAX, 30, "2024-12-31", "2024-01-01"]] } }).replace(/"10-Q"(,"fy":2025,"fp":"Q3","filed":"2025-11-04","start":"2024-01-01")/, '"10-K"$1');
    expect(await call("get_us_fact_sheets", { securities: ["NYSE:SHEX"] })).toMatchObject({ result: { companies: [{ years: [{ to: YEAR, operatingProfit: null, profitBeforeTax: "40.0", writeDowns: "7.0", writeDownsOutsideProfit: "900.0" }, { operatingProfit: null, profitBeforeTax: "30.0" }] }] } });
  });

  it("gives no count of a year before when that count is from long before (made up)", async () => {
    body = companyFacts({ covers: [[3 * M, "2011-10-28", "before"], [33 * M, "2012-10-27", "before"]] });
    const r = (await call("get_us_fact_sheets", { securities: ["NYSE:SHEX"] })) as { result: { companies: [{ shares: object }] } };
    expect(r.result.companies[0].shares).not.toHaveProperty("yearBefore");
  });

  it("marks a jump in the count that is likely a split", async () => {
    body = companyFacts({ covers: [[3 * M, "2025-10-28", "before"], [33 * M, "2026-10-27", "now"]] });
    expect(await call("get_us_fact_sheets", { securities: ["NYSE:SHEX"] })).toMatchObject({ result: { companies: [{ shares: { maybeSplit: true } }] } });
  });

  it("keeps a comparison with peers as a version made by Claude, and shows it beside the valuations (D-199)", async () => {
    const names = ["SHEX", "PEA", "PEB", "PEC"];
    await universeRepository(db).saveCompanies(names.map((ticker, i) => ({ cik: String(21 + i), name: `${ticker} Example Inc`, ticker, exchange: "NYSE" as const })), new Date("2026-12-02T00:00:00Z"));
    for (const [i, ticker] of names.entries()) {
      const s = await client.query<{ id: string }>("insert into securities (exchange_id, ticker, name, type, currency) select id, $1, $1 || ' Example Inc', 'stock', 'USD' from exchanges where code = 'NYSE' returning id", [ticker]);
      await client.query("insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) values ($1, '2027-01-19', $2, 'USD', 'test', 'personal', now())", [s.rows[0]!.id, 10 + i * 2]);
    }
    const peers = names.slice(1).map((t) => ({ security: `NYSE:${t}`, reason: "Made up: sells the same things to the same buyers." }));
    const save = (more: object = {}) => call("save_us_peer_comparison", { security: "NYSE:SHEX", peers, ...more });
    expect(await save({ peers: [...peers, peers[0]] })).toMatchObject({ ok: false });
    // The same figures for all four, so it is worth what the middle one costs.
    expect(await save({ notes: "Made-up note." })).toMatchObject({ ok: true, result: { versionNumber: 1, peersUsed: ["NYSE:PEA", "NYSE:PEB", "NYSE:PEC"], leftOut: [], range: { middle: "14.00" } } });
    expect(await save()).toMatchObject({ ok: false, message: expect.stringContaining("whatChanged") });
    expect(await save({ whatChanged: "Newer prices" })).toMatchObject({ ok: true, result: { versionNumber: 2 } });
    const audit = await client.query("select actor from audit_log where entity_type = 'comparables_versions'");
    expect(audit.rows).toEqual([{ actor: "automation" }, { actor: "automation" }]);
  });

  it("finds a look saved under a ticker the company has given up", async () => {
    const look = { security: "NYSE:OLDX", name: "Old Example", lookedOn: "2027-01-09", price: "10", priceDate: "2027-01-08", bear: "4", base: "9", bull: "15", verdict: "set_aside", reason: "Made-up: sales are flat.", lookAgainBelow: "6.5" };
    expect(await call("save_first_looks", { looks: [look, { ...look, security: "NYSE:ELSE", name: "Older Example" }] })).toMatchObject({ ok: true });
    expect(await call("list_first_looks", { securities: ["NYSE:SHEX", "NYSE:NONE"] })).toMatchObject({ result: { neverLookedAt: ["NYSE:NONE"], lookedAtUnderAnOldTicker: [{ security: "NYSE:SHEX", lookedAtAs: "NYSE:OLDX" }], looks: [{ security: "NYSE:OLDX" }] } });
  });
});
