import { beforeAll, expect, it } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { pricesRepository } from "@/core/db/repositories/prices";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import { OPPORTUNITY_CURRENT, plainDate, QUALITY_STANDARD_V1, toDecimal, type ScoreTemplate } from "@/core/finance";
import { exampleBearCaseFile } from "@/core/research/fixtures/example-bear-case";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";
import { loadNewCompanies } from "@/core/research/new-companies-load";
import { loadPickPrice } from "@/core/research/pick-price";
import { loadWeeklyPicks } from "@/core/research/picks";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { acceptCase } from "@/modules/research/services/accept-case";
import { createTestDatabase, createUser } from "./test-database";

/**
 * The whole path of a US company Orion finds itself: spotted, priced, accounts
 * from SEC, Claude's drafts through the connector, accepted with one button,
 * then one of Orion's picks. Made-up company and figures.
 */
const ALICE = "00000000-0000-4000-8000-0000000f2b01";
const NOW = new Date("2027-01-10T01:00:00Z");
const TODAY = plainDate("2027-01-10");
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let securityId: string;

const call = async (name: string, input: unknown) => {
  const outcome = await runTool(ORION_TOOLS.find((t) => t.name === name)!, { db, userId: ALICE, origin: "https://orion.example", now: NOW }, input);
  if (!outcome.ok) throw new Error(JSON.stringify(outcome));
  return outcome;
};
const only = async () => (await loadNewCompanies(db, ALICE, NOW))[0]!;
const judge = (t: ScoreTemplate, score: number) => t.pillars.flatMap((p) => p.subFactors.filter((f) => f.kind === "rubric").map((f) => ({ key: f.key, score, reason: "Made-up." })));

/** One year of a steady, profitable, debt-free company, in US dollars. */
const accounts = (year: number, revenue: number) => {
  const base = { fiscalPeriod: `FY${year}`, periodStart: plainDate(`${year}-01-01`), periodEnd: plainDate(`${year}-12-31`), periodLength: "annual" as const, accountingStandard: "us_gaap" as const, currency: "USD" as const, unit: toDecimal(1) };
  const lines = (f: Record<string, number>) => Object.entries(f).map(([code, value]) => ({ label: code, code, value: toDecimal(value) }));
  const m = revenue * 1_000_000;
  return [
    { ...base, type: "income" as const, lineItems: lines({ revenue: m, cost_of_revenue: m * 0.4, operating_income: m * 0.25, interest_expense: 0, pretax_income: m * 0.25, income_tax: m * 0.05, net_income: m * 0.2, diluted_shares: 10_000_000 }) },
    { ...base, type: "balance_sheet" as const, lineItems: lines({ cash: m * 0.3, current_debt: 0, long_term_debt: 0, shareholders_equity: m * 0.8 }) },
    { ...base, type: "cash_flow" as const, lineItems: lines({ operating_cash_flow: m * 0.26, capital_expenditure: m * 0.03 }) },
  ];
};

beforeAll(async () => {
  const t = await createTestDatabase();
  db = t.db;
  await createUser(t.client, ALICE, "alice-found@example.com");
  securityId = (await securityMasterRepository(db).ensure({ exchangeCode: "NASDAQ", ticker: "FNDX", name: "Found Example Inc", type: "stock", currency: "USD" }, ALICE, "test")).id;
  await ideasRepository(db, ALICE).addStep(securityId, { stage: "spotted", reason: "Made-up idea.", source: "Made-up list", occurredOn: plainDate("2027-01-02") });
  await pricesRepository(db).upsert(securityId, [{ date: plainDate("2027-01-08"), open: null, high: null, low: null, close: toDecimal("9"), adjustedClose: null, volume: null, currency: "USD" as const }], { provider: "test", licence: "personal", retrievedAt: NOW });
  await financialStatementsRepository(db).upsert(securityId, [accounts(2022, 70), accounts(2023, 80), accounts(2024, 90), accounts(2025, 100)].flat(), { provider: "sec_edgar", licence: "public", retrievedAt: NOW } as never);
});

it("hands Claude the stored accounts and the base year of a valuation, and invents none of the future", async () => {
  const f = (await call("get_company_figures", { security: "NASDAQ:FNDX" })).result as { accounts: { fiscalPeriod: string; lines: Record<string, string> }[]; ratios: { values: Record<string, string> }[]; valuationStart: { inputs: Record<string, unknown>; lastYearRatios: Record<string, string | null>; firstForecastYear: string; toSet: string[] } };
  // Its next reports are listed, marked as worked out rather than announced.
  const { comingDates } = f as unknown as { comingDates: { date: string; status: string; what: string; basis: string }[] };
  expect(comingDates.length).toBeGreaterThan(0);
  expect(comingDates.every((c) => c.status === "expected" && c.basis !== "")).toBe(true);
  expect(f).toMatchObject({ price: { close: "9", currency: "USD", date: "2027-01-08" }, source: { provider: "sec_edgar" } });
  expect(f.accounts.map((a) => a.fiscalPeriod)).toEqual(["FY2022", "FY2023", "FY2024", "FY2025"]);
  expect(f.accounts.at(-1)!.lines).toMatchObject({ revenue: "100000000", capital_expenditure: "3000000" });
  expect(f.ratios.at(-1)!.values).toMatchObject({ operating_margin: "0.25", revenue_growth: "0.1111" });
  // 100m of sales, 30m of cash, no debt, 25% margin, 5m tax on 25m.
  expect(f.valuationStart).toMatchObject({
    firstForecastYear: "FY2026",
    inputs: { format: 1, currency: "USD", unit: "1000000", baseRevenue: "100", debt: "0", cash: "30", sharesOutstanding: "10000000", price: "9", priceDate: "2027-01-08" },
    lastYearRatios: { ebitMargin: "0.25", taxRate: "0.2", capexToRevenue: "0.03" },
  });
  expect(f.valuationStart.inputs).not.toHaveProperty("scenarios");
  expect(f.valuationStart.toSet).toEqual(expect.arrayContaining(["baseNetWorkingCapital", "depreciationToRevenue", "weightPasses"]));

  // Filled in, it is a valuation Orion accepts.
  const { inputs } = f.valuationStart;
  const saved = (await call("save_valuation_draft", { security: "NASDAQ:FNDX", inputs: { ...exampleValuationInputs, ...inputs } })) as { result: { draftId: string } };
  expect(await valuationDraftsRepository(db, ALICE).discard(saved.result.draftId)).toBe(true);
});

it("goes from found to one of Orion's picks with nothing but the connector's drafts and one press", async () => {
  expect((await only()).next).toMatchObject({ who: "claude" });
  const ref = { exchange: "NASDAQ", code: "FNDX", name: "Found Example Inc" } as const;
  await call("save_research_draft", { file: JSON.stringify({ ...exampleResearchFile(), security: ref }) });
  await call("save_valuation_draft", { security: "NASDAQ:FNDX", inputs: { ...exampleValuationInputs, currency: "USD" }, notes: "Made-up." });
  await call("save_bear_case", { file: JSON.stringify({ ...exampleBearCaseFile(), security: ref }) });
  await call("save_score_draft", { security: "NASDAQ:FNDX", kind: "quality", templateId: QUALITY_STANDARD_V1.id, judgements: judge(QUALITY_STANDARD_V1, 7.5) });
  await call("save_score_draft", { security: "NASDAQ:FNDX", kind: "opportunity", templateId: "opportunity", judgements: judge(OPPORTUNITY_CURRENT, 7.5) });

  const found = await only();
  expect(found.next).toMatchObject({ step: "review_drafts", who: "ollie" });
  expect(await acceptCase(db, ALICE, securityId, found.draftIds, NOW)).toEqual({ saved: 5, problem: null });

  const runs = (await scoreRunsRepository(db, ALICE).latestBySecurity([securityId])).get(securityId)!;
  expect(runs.quality?.total).not.toBeNull();
  // It has no debt, so there is no interest to cover: that counts for it, not as missing evidence (D-075).
  expect(runs.quality?.missing).not.toContain("interest_cover");
  expect(runs.opportunity?.verdict?.action).toBe("buy_candidate");
  expect(await loadPickPrice(db, ALICE, securityId, TODAY)).toMatchObject({ result: { kind: "now" } });
  expect((await loadWeeklyPicks(db, ALICE, TODAY)).picks.map((p) => p.ticker)).toEqual(["FNDX"]);
});
