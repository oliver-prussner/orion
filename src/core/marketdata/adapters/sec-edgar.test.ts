import { FOREIGN_SHARE_LABEL } from "@/core/finance";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ProviderError } from "../errors";
import { InMemoryRawResponseStore } from "../raw-store";
import { fetchSecFrame, parseSecCompanyFacts, parseSecCompanyTickers, parseSecFrame, parseSecQuarters, parseSecTickersExchange, SecEdgarProvider, secFrameKey, secTicker } from "./sec-edgar";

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

  it("reads capital spending and depreciation under the tags NVIDIA, Visa and Microsoft use", () => {
    // Real 10-K facts, from the company facts Orion stored on 24 December 2026.
    const facts = (entityName: string, start: string, end: string, fy: number, tags: Record<string, number>) =>
      JSON.stringify({
        cik: 1,
        entityName,
        facts: {
          "us-gaap": Object.fromEntries(
            Object.entries(tags).map(([tag, val]) => [tag, { units: { USD: [{ start, end, val, accn: "a", fy, fp: "FY", form: "10-K", filed: "2026-11-01" }] } }]),
          ),
        },
      });
    const cashFlow = (body: string) => values(parseSecCompanyFacts({ body }).find((s) => s.type === "cash_flow"));

    // NVIDIA has a total as well as the parts: the total is used, never both.
    const nvidia = { DepreciationDepletionAndAmortization: 2_843_000_000, Depreciation: 2_400_000_000, AmortizationOfIntangibleAssets: 488_000_000, PaymentsToAcquireProductiveAssets: 6_042_000_000 };
    expect(cashFlow(facts("NVIDIA CORP", "2025-01-27", "2026-01-25", 2025, nvidia))).toEqual({ depreciation_amortization: "2843000000", capital_expenditure: "6042000000" });

    const visa = { DepreciationAndAmortization: 1_403_000_000, PaymentsToAcquireProductiveAssets: 1_671_000_000 };
    expect(cashFlow(facts("VISA INC.", "2025-10-01", "2026-09-30", 2026, visa))).toEqual({ depreciation_amortization: "1403000000", capital_expenditure: "1671000000" });

    // 34,300 + 4,700 ($ millions).
    const microsoft = { Depreciation: 34_300_000_000, AmortizationOfIntangibleAssets: 4_700_000_000, PaymentsToAcquirePropertyPlantAndEquipment: 115_948_000_000 };
    expect(cashFlow(facts("MICROSOFT CORP", "2025-07-01", "2026-06-30", 2026, microsoft))).toEqual({ depreciation_amortization: "39000000000", capital_expenditure: "115948000000" });

    // Made-up companies. Software beside the plain property line counts, one software tag only, plus other intangibles: 40 + 5.
    const software = { PaymentsToAcquirePropertyPlantAndEquipment: 10, PaymentsToDevelopSoftware: 40, PaymentsForSoftware: 40, PaymentsToAcquireIntangibleAssets: 5 };
    expect(cashFlow(facts("BUILDER INC", "2025-07-01", "2026-06-30", 2026, software))).toEqual({ capital_expenditure: "10", other_capital_expenditure: "45" });
    // "Productive assets" can already include software, so nothing is added.
    expect(cashFlow(facts("LUMPED INC", "2025-07-01", "2026-06-30", 2026, { PaymentsToAcquireProductiveAssets: 50, PaymentsToDevelopSoftware: 40 }))).toEqual({ capital_expenditure: "50" });
  });

  it("reads short-term investments, from the next quarterly report when no annual report has them", () => {
    // Made-up company.
    const at = (end: string, val: number, form = "10-K", fp = "FY", filed = "2026-02-20") => ({ end, val, accn: `${form}${end}`, fy: 2025, fp, form, filed });
    const read = (tags: Record<string, unknown[]>) =>
      values(parseSecCompanyFacts({ body: JSON.stringify({ cik: 1, entityName: "SAVER INC", facts: { "us-gaap": Object.fromEntries(Object.entries({ CashAndCashEquivalentsAtCarryingValue: [at("2025-12-31", 10)], AssetsCurrent: [at("2025-12-31", 100)], ...tags }).map(([tag, USD]) => [tag, { units: { USD } }])) } }) }).find((s) => s.type === "balance_sheet")).short_term_investments;
    expect(read({ MarketableSecuritiesCurrent: [at("2025-12-31", 60)], AvailableForSaleSecuritiesCurrent: [at("2025-12-31", 55)] })).toBe("60");
    expect(read({ DebtSecuritiesCurrent: [at("2025-12-31", 40, "10-Q", "Q1", "2026-05-20"), at("2026-03-31", 45, "10-Q", "Q1", "2026-05-20")] })).toBe("40");
    // An annual report's figure wins over a quarterly one, whichever tag it is under.
    expect(read({ ShortTermInvestments: [at("2025-12-31", 40, "10-Q", "Q1", "2026-05-20")], MarketableSecuritiesCurrent: [at("2025-12-31", 60)] })).toBe("60");
    // 10 + 95 is more than all current assets.
    expect(read({ ShortTermInvestments: [at("2025-12-31", 95)] })).toBeUndefined();
    expect(read({})).toBeUndefined();
  });

  it("takes the revenue tag that is the company's total", () => {
    // A made-up company that rents out equipment: contract revenue leaves the rent out.
    const fact = (start: string, end: string, val: number) => ({ start, end, val, accn: "a", fy: 2025, fp: "FY", form: "10-K", filed: "2026-02-20" });
    const y2024 = ["2024-01-01", "2024-12-31"] as const;
    const y2025 = ["2025-01-01", "2025-12-31"] as const;
    const revenue = (tags: Record<string, unknown[]>) =>
      parseSecCompanyFacts({ body: JSON.stringify({ cik: 1, entityName: "EXAMPLE RENTAL INC", facts: { "us-gaap": Object.fromEntries(Object.entries(tags).map(([tag, USD]) => [tag, { units: { USD } }])) } }) })
        .filter((s) => s.type === "income")
        .map((s) => values(s).revenue);
    const contract = "RevenueFromContractWithCustomerExcludingAssessedTax";
    expect(revenue({ [contract]: [fact(...y2024, 80), fact(...y2025, 90)], Revenues: [fact(...y2025, 210)] })).toEqual(["80", "210"]);
    // Revenues is one part of the business.
    expect(revenue({ [contract]: [fact(...y2025, 1000)], Revenues: [fact(...y2025, 210)] })).toEqual(["1000"]);
    expect(revenue({ RevenueFromContractWithCustomerIncludingAssessedTax: [fact(...y2025, 70)] })).toEqual(["70"]);
  });

  it("works out long-term debt from the total when only that is given", () => {
    const fact = (val: number) => [{ end: "2025-12-31", val, accn: "a", fy: 2025, fp: "FY", form: "10-K", filed: "2026-02-20" }];
    const balance = (tags: Record<string, number>) =>
      values(parseSecCompanyFacts({ body: JSON.stringify({ cik: 1, entityName: "EXAMPLE INC", facts: { "us-gaap": Object.fromEntries(Object.entries({ Assets: 900, ...tags }).map(([tag, v]) => [tag, { units: { USD: fact(v) } }])) } }) }).find((s) => s.type === "balance_sheet"));
    // 500 in all, 40 of it due within a year.
    expect(balance({ LongTermDebt: 500, LongTermDebtCurrent: 40 })).toMatchObject({ long_term_debt: "460", current_debt: "40" });
    expect(balance({ LongTermDebt: 500 }).long_term_debt).toBe("500");
    expect(balance({ LongTermDebt: 500, LongTermDebtNoncurrent: 470 }).long_term_debt).toBe("470");
    // The two do not fit together, so nothing is guessed.
    expect(balance({ LongTermDebt: 30, LongTermDebtCurrent: 40 }).long_term_debt).toBeUndefined();
    // Only convertible notes, and no tag for the whole (D-102). A tag for the whole wins.
    expect(balance({ ConvertibleLongTermNotesPayable: 300, DebtCurrent: 5 })).toMatchObject({ long_term_debt: "300", current_debt: "5" });
    expect(balance({ ConvertibleLongTermNotesPayable: 300, LongTermDebtNoncurrent: 470 }).long_term_debt).toBe("470");
    expect(balance({ ConvertibleLongTermNotesPayable: 300, LongTermDebt: 30, LongTermDebtCurrent: 40 }).long_term_debt).toBeUndefined();
    // Two kinds can overlap, a zero says nothing, and it cannot be more than all that is due after a year.
    expect(balance({ ConvertibleLongTermNotesPayable: 300, UnsecuredLongTermDebt: 300 }).long_term_debt).toBeUndefined();
    expect(balance({ ConvertibleLongTermNotesPayable: 300, SecuredLongTermDebt: 0 }).long_term_debt).toBe("300");
    expect(balance({ LongTermLineOfCredit: 0 }).long_term_debt).toBeUndefined();
    expect(balance({ LongTermLineOfCredit: 300, Liabilities: 400, LiabilitiesCurrent: 150 }).long_term_debt).toBeUndefined();
  });

  it("counts silence about borrowings as none only when nothing points to debt (D-145)", () => {
    const balance = (tags: Record<string, number>, over: Record<string, number> = {}) => {
      const fact = (val: number, start?: string) => [{ ...(start ? { start } : {}), end: "2025-12-31", val, accn: "a", fy: 2025, fp: "FY", form: "10-K", filed: "2026-02-20" }];
      const facts = [
        ...Object.entries({ Assets: 10_000, LiabilitiesCurrent: 900, ...tags }).filter(([, v]) => !Number.isNaN(v)).map(([tag, v]) => [tag, { units: { USD: fact(v) } }]),
        ...Object.entries({ NetCashProvidedByUsedInOperatingActivities: 800, ...over }).map(([tag, v]) => [tag, { units: { USD: fact(v, "2025-01-01") } }]),
      ];
      const sheet = parseSecCompanyFacts({ body: JSON.stringify({ cik: 1, entityName: "EXAMPLE INC", facts: { "us-gaap": Object.fromEntries(facts) } }) }).find((s) => s.type === "balance_sheet");
      const { current_debt, long_term_debt } = values(sheet);
      return [current_debt, long_term_debt];
    };
    const none = ["0", "0"];
    const missing = [undefined, undefined];
    expect(balance({})).toEqual(none);
    // An unused facility, its small fee, tax and securities say nothing about money owed.
    expect(balance({ LineOfCreditFacilityMaximumBorrowingCapacity: 5_000, AvailableForSaleSecuritiesDebtSecurities: 3_000, LineOfCredit: 0 }, { InterestExpense: 10 })).toEqual(none);
    // Interest above 0.1% of assets, a balance under another tag, or a repayment above 1% of assets.
    expect(balance({}, { InterestExpense: 11 })).toEqual(missing);
    expect(balance({ NotesPayable: 1 })).toEqual(missing);
    expect(balance({}, { RepaymentsOfDebt: 101 })).toEqual(missing);
    expect(balance({}, { RepaymentsOfDebt: 100 })).toEqual(none);
    // A bank gives no current liabilities; and a debt line the company does give is kept as it is.
    expect(balance({ LiabilitiesCurrent: Number.NaN })).toEqual(missing);
    expect(balance({ LongTermDebtNoncurrent: 400 })).toEqual([undefined, "400"]);
  });

  it("works out profit before tax when only the profit after it and the tax are given (D-148)", () => {
    const pretax = (tags: Record<string, number>) =>
      values(parseSecCompanyFacts({ body: JSON.stringify({ cik: 1, entityName: "EXAMPLE INC", facts: { "us-gaap": Object.fromEntries(Object.entries({ Revenues: 1000, ...tags }).map(([tag, val]) => [tag, { units: { USD: [{ start: "2025-01-01", end: "2025-12-31", val, accn: "a", fy: 2025, fp: "FY", form: "10-K", filed: "2026-02-20" }] } }])) } }) }).find((s) => s.type === "income")).pretax_income;
    const before = "IncomeLossFromContinuingOperationsBeforeIncomeTaxes";
    expect(pretax({ NetIncomeLoss: 70, IncomeTaxExpenseBenefit: 30, [`${before}ExtraordinaryItemsNoncontrollingInterest`]: 105 })).toBe("105");
    expect(pretax({ NetIncomeLoss: 70, IncomeTaxExpenseBenefit: 30 })).toBe("100");
    // The whole group's 75 counts, not only the owners' 70, and 5 of it came from a business that was sold.
    expect(pretax({ NetIncomeLoss: 70, ProfitLoss: 75, IncomeTaxExpenseBenefit: 30, IncomeLossFromDiscontinuedOperationsNetOfTax: 5 })).toBe("100");
    expect(pretax({ NetIncomeLoss: 70, IncomeLossFromContinuingOperations: 60, IncomeTaxExpenseBenefit: 30 })).toBe("90");
    expect(pretax({ NetIncomeLoss: 70, IncomeTaxExpenseBenefit: 30, [`${before}Domestic`]: 90, [`${before}Foreign`]: 12 })).toBe("102");
    expect(pretax({ NetIncomeLoss: 70 })).toBeUndefined();
  });

  it("reads what came from businesses sold, the owners' part first (D-212)", () => {
    const sold = (tags: Record<string, number>) =>
      values(parseSecCompanyFacts({ body: JSON.stringify({ cik: 1, entityName: "EXAMPLE INC", facts: { "us-gaap": Object.fromEntries(Object.entries({ Revenues: 1000, NetIncomeLoss: 70, ...tags }).map(([tag, val]) => [tag, { units: { USD: [{ start: "2025-01-01", end: "2025-12-31", val, accn: "a", fy: 2025, fp: "FY", form: "10-K", filed: "2026-02-20" }] } }])) } }) }).find((s) => s.type === "income")).discontinued_operations;
    expect(sold({ IncomeLossFromDiscontinuedOperationsNetOfTax: 12, IncomeLossFromDiscontinuedOperationsNetOfTaxAttributableToReportingEntity: 9 })).toBe("9");
    expect(sold({ IncomeLossFromDiscontinuedOperationsNetOfTax: -12 })).toBe("-12");
    expect(sold({})).toBeUndefined();
  });

  it("reads a share count given in thousands as whole shares, by the earnings per share (D-149)", () => {
    const shares = (count: number, profit: number, eps?: number, tag = "EarningsPerShareDiluted") => {
      const fact = (val: number) => [{ start: "2025-01-01", end: "2025-12-31", val, accn: "a", fy: 2025, fp: "FY", form: "10-K", filed: "2026-02-20" }];
      const facts = { NetIncomeLoss: { units: { USD: fact(profit) } }, WeightedAverageNumberOfDilutedSharesOutstanding: { units: { shares: fact(count) } }, ...(eps === undefined ? {} : { [tag]: { units: { "USD/shares": fact(eps) } } }) };
      return values(parseSecCompanyFacts({ body: JSON.stringify({ cik: 1, entityName: "EXAMPLE INC", facts: { "us-gaap": facts } }) }).find((s) => s.type === "income")).diluted_shares;
    };
    // 160 million over 2.00 a share is 80 million shares, a thousand times the 80,000 given.
    expect(shares(80_000, 160_000_000, 2)).toBe("80000000");
    expect(shares(80, -16_000_000, -0.2)).toBe("80000000");
    expect(shares(80_000, -16_000_000, -0.2, "EarningsPerShareBasicAndDiluted")).toBe("80000000");
    expect(shares(80_000_000, 160_000_000, 2)).toBe("80000000");
    // Preferred dividends leave a gap, but nothing like a thousand times; without earnings per share nothing is changed.
    expect(shares(80_000_000, 160_000_000, 0.5)).toBe("80000000");
    expect(shares(80_000, 160_000_000)).toBe("80000");
    expect(shares(80_000, 160_000_000, 0)).toBe("80000");
  });

  it("reads what is owed on finance leases once (D-153)", () => {
    const leases = (balances: Record<string, number>) => {
      const facts = Object.fromEntries(Object.entries({ Assets: 1000, ...balances }).map(([tag, val]) => [tag, { units: { USD: [{ end: "2025-12-31", val, accn: "a", fy: 2025, fp: "FY", form: "10-K", filed: "2026-02-20" }] } }]));
      return values(parseSecCompanyFacts({ body: JSON.stringify({ cik: 1, entityName: "EXAMPLE INC", facts: { "us-gaap": facts } }) }).find((s) => s.type === "balance_sheet")).finance_leases;
    };
    const parts = { FinanceLeaseLiabilityCurrent: 7, FinanceLeaseLiabilityNoncurrent: 269 };
    expect(leases({ ...parts, LongTermDebtNoncurrent: 29 })).toBe("276");
    expect(leases({ ...parts, FinanceLeaseLiability: 276 })).toBe("276");
    expect(leases({ FinanceLeaseLiability: 66 })).toBe("66");
    // A debt tag that holds leases already counts them.
    expect(leases({ ...parts, LongTermDebtAndCapitalLeaseObligations: 300 })).toBe("7");
    expect(leases({ FinanceLeaseLiability: 66, LongTermDebtAndCapitalLeaseObligations: 300 })).toBeUndefined();
    expect(leases({ OperatingLeaseLiabilityNoncurrent: 50, FinanceLeaseLiability: 0 })).toBeUndefined();
  });

  it("adds up what outside owners and preferred holders have (D-150)", () => {
    const claims = (balances: Record<string, number>) => {
      const facts = Object.fromEntries(Object.entries({ Assets: 1000, ...balances }).map(([tag, val]) => [tag, { units: { USD: [{ end: "2025-12-31", val, accn: "a", fy: 2025, fp: "FY", form: "10-K", filed: "2026-02-20" }] } }]));
      return values(parseSecCompanyFacts({ body: JSON.stringify({ cik: 1, entityName: "EXAMPLE INC", facts: { "us-gaap": facts } }) }).find((s) => s.type === "balance_sheet")).other_equity_claims;
    };
    expect(claims({ StockholdersEquity: 400, MinorityInterest: 90, RedeemableNoncontrollingInterestEquityCarryingAmount: 10 })).toBe("100");
    expect(claims({ StockholdersEquity: 400, TemporaryEquityCarryingAmountAttributableToParent: 250, TemporaryEquityCarryingAmount: 250 })).toBe("250");
    // Equity that already holds the minority interest, and a company with none.
    expect(claims({ StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest: 490, MinorityInterest: 90 })).toBeUndefined();
    expect(claims({ StockholdersEquity: 400, MinorityInterest: 0 })).toBeUndefined();
    // Redeemable preferred shares under the company's own tag: the balance sheet still has to add up (D-198).
    expect(claims({ Liabilities: 500, StockholdersEquity: 364 })).toBe("136");
    expect(claims({ Liabilities: 500, StockholdersEquity: 364, MinorityInterest: 36 })).toBe("136");
    expect(claims({ Liabilities: 1500, StockholdersEquity: -636 })).toBe("136");
    expect(claims({ Liabilities: 500, StockholdersEquity: 495 })).toBeUndefined();
    expect(claims({ Liabilities: 500, StockholdersEquity: 0 })).toBeUndefined();
  });

  it("takes the interest paid in cash when no interest expense is given (D-103)", () => {
    const income = (tags: Record<string, number>) =>
      parseSecCompanyFacts({ body: JSON.stringify({ cik: 1, entityName: "EXAMPLE INC", facts: { "us-gaap": Object.fromEntries(Object.entries({ NetIncomeLoss: 90, ...tags }).map(([tag, val]) => [tag, { units: { USD: [{ start: "2025-01-01", end: "2025-12-31", val, accn: "a", fy: 2025, fp: "FY", form: "10-K", filed: "2026-02-20" }] } }])) } }) }).find((s) => s.type === "income");
    const interest = (tags: Record<string, number>) => { const item = income(tags)?.lineItems.find((l) => l.code === "interest_expense"); return item && [item.value.toString(), item.label]; };
    expect(interest({ InterestExpense: 12, InterestPaidNet: 10 })).toEqual(["12", "Interest expense"]);
    expect(interest({ InterestAndDebtExpense: 12, InterestPaidNet: 10 })).toEqual(["12", "Interest expense"]);
    expect(interest({ InterestPaidNet: 10, InterestPaid: 11 })).toEqual(["10", "Interest paid in cash (no interest expense is given)"]);
    expect(interest({ InterestPaid: 0 })?.[0]).toBe("0");
    expect(interest({ InterestPaidNet: -3 })).toBeUndefined();
    expect(interest({})).toBeUndefined();
  });

  it("reads the largest write-down, unless the depreciation line already holds it (D-107)", () => {
    const year = (y: number, val: number) => ({ start: `${y}-01-01`, end: `${y}-12-31`, val, accn: `a${y}`, fy: y, fp: "FY", form: "10-K", filed: `${y + 1}-02-20` });
    const impairment = (tags: Record<string, ReturnType<typeof year>[]>) =>
      parseSecCompanyFacts({ body: JSON.stringify({ cik: 1, entityName: "EXAMPLE INC", facts: { "us-gaap": Object.fromEntries(Object.entries({ OperatingIncomeLoss: [year(2024, 90), year(2025, -300)], ...tags }).map(([tag, f]) => [tag, { units: { USD: f } }])) } }) })
        .find((s) => s.type === "income" && s.periodEnd === "2025-12-31")?.lineItems.find((l) => l.code === "impairment")?.value.toString();
    const depreciation = (now: number) => ({ DepreciationDepletionAndAmortization: [year(2024, 100), year(2025, now)] });
    // 400 of goodwill is part of the 450 in all.
    const writeDown = { GoodwillImpairmentLoss: [year(2025, 400)], AssetImpairmentCharges: [year(2025, 450)] };
    expect(impairment({ ...depreciation(105), ...writeDown })).toBe("450");
    expect(impairment(writeDown)).toBe("450");
    // Depreciation rose from 100 to 540: the write-down is in it.
    expect(impairment({ ...depreciation(540), ...writeDown })).toBeUndefined();
    expect(impairment({ ...depreciation(105), GoodwillImpairmentLoss: [year(2025, 0)] })).toBeUndefined();
    // Another year's write-down is not this year's.
    expect(impairment({ GoodwillImpairmentLoss: [year(2024, 400)] })).toBeUndefined();
  });

  it("reads newer companies, whose CIK is text, and foreign annual reports", () => {
    const body = (cik: number | string, form: string) =>
      JSON.stringify({ cik, entityName: "EXAMPLE INC", facts: { "us-gaap": { NetIncomeLoss: { units: { USD: [{ start: "2025-01-01", end: "2025-12-31", val: 7, accn: "a", fy: 2025, fp: "FY", form, filed: "2026-02-20" }] } } } } });
    for (const [cik, form] of [["0002000001", "10-K"], [1, "20-F"], [1, "40-F"]] as const) expect(parseSecCompanyFacts({ body: body(cik, form) })).toHaveLength(1);
    // A year's total with no start date is left out instead of stopping the whole company.
    const undated = body(1, "10-K").replace('"start":"2025-01-01",', "");
    expect(parseSecCompanyFacts({ body: undated })).toHaveLength(0);
    // A foreign company's half-year report is not an annual one.
    expect(parseSecCompanyFacts({ body: body(1, "6-K") })).toHaveLength(0);
  });

  it("reads cash from the cash flow total, less restricted cash, when there is no cash line (D-133)", () => {
    const at = (val: number) => [{ end: "2025-12-31", val, accn: "a", fy: 2025, fp: "FY", form: "10-K", filed: "2026-02-20" }];
    const cash = (tags: Record<string, number>) =>
      parseSecCompanyFacts({ body: JSON.stringify({ cik: 1, entityName: "EXAMPLE INC", facts: { "us-gaap": Object.fromEntries(Object.entries({ Assets: 1000, ...tags }).map(([tag, v]) => [tag, { units: { USD: at(v) } }])) } }) })[0]!
        .lineItems.find((l) => l.code === "cash")?.value.toString();
    const total = { CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents: 100 };
    expect(cash({ ...total, AssetsCurrent: 300 })).toBe("100");
    expect(cash({ ...total, AssetsCurrent: 300, RestrictedCashCurrent: 15, RestrictedCashNoncurrent: 5 })).toBe("80");
    // Its own cash line comes first.
    expect(cash({ ...total, AssetsCurrent: 300, CashAndCashEquivalentsAtCarryingValue: 70 })).toBe("70");
    // No current assets (a bank), more cash than current assets, or restricted cash counted twice: left missing.
    expect(cash(total)).toBeUndefined();
    expect(cash({ ...total, AssetsCurrent: 90 })).toBeUndefined();
    expect(cash({ ...total, AssetsCurrent: 300, RestrictedCash: 60, RestrictedCashCurrent: 60 })).toBeUndefined();
  });

  it("marks the share count of a foreign company, whose US-listed share may stand for several", () => {
    const label = (form: string) =>
      parseSecCompanyFacts({ body: JSON.stringify({ cik: 1, entityName: "EXAMPLE PLC", facts: { "us-gaap": { WeightedAverageNumberOfDilutedSharesOutstanding: { units: { shares: [{ start: "2025-01-01", end: "2025-12-31", val: 500, accn: "a", fy: 2025, fp: "FY", form, filed: "2026-04-20" }] } } } } }) })[0]!.lineItems.map((l) => l.label);
    expect(label("20-F")).toEqual([FOREIGN_SHARE_LABEL]);
    expect(label("10-K")).toEqual(["Diluted weighted average shares"]);
    // Canadian companies file 40-F and list their ordinary shares.
    expect(label("40-F")).toEqual(["Diluted weighted average shares"]);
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

// A frames response in the shape SEC documents
// (https://www.sec.gov/edgar/sec-api-documentation), with made-up filers: this
// environment cannot reach data.sec.gov to record one.
const frameBody = `{"taxonomy":"us-gaap","tag":"Revenues","ccp":"CY2025","uom":"USD","label":"Revenues","description":"Amount of revenue.","pts":2,"data":[
{"accn":"0000000001-26-000001","cik":1,"entityName":"Example Widgets Inc. ","loc":"US-DE","end":"2025-12-31","val":123456789012345678},
{"accn":"0000000002-26-000002","cik":22,"entityName":"Made Up Corp","loc":"US-NY","end":"2025-06-30","val":-5.25}]}`;

describe("SEC frames", () => {
  it("parses every filer's figure with its exact digits", () => {
    const frame = parseSecFrame({ body: frameBody });
    expect(frame).toMatchObject({ concept: "Revenues", unit: "USD", period: "CY2025" });
    expect(frame.rows.map((r) => [r.cik, r.entityName, r.accession, r.end, r.value.toString()])).toEqual([
      ["1", "Example Widgets Inc.", "0000000001-26-000001", "2025-12-31", "123456789012345678"],
      ["22", "Made Up Corp", "0000000002-26-000002", "2025-06-30", "-5.25"],
    ]);
  });

  it("rejects an unexpected shape", () => {
    expect(() => parseSecFrame({ body: '{"tag":"Revenues"}' })).toThrow(ProviderError);
    expect(() => parseSecFrame({ body: "not json" })).toThrow(ProviderError);
  });

  it("fetches once a week through the raw store with SEC's User-Agent", async () => {
    const store = new InMemoryRawResponseStore();
    const seen: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      seen.push(String(url));
      return new Response(frameBody, { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const options = { store, userAgent: "Orion test", fetchImpl, now: () => new Date("2026-12-19T00:00:00Z") };
    const first = await fetchSecFrame(options, "Revenues", "USD", "CY2025");
    const second = await fetchSecFrame(options, "Revenues", "USD", "CY2025");
    expect(first.data.rows).toHaveLength(2);
    expect(second.retrievedAt).toEqual(first.retrievedAt);
    expect(seen).toEqual(["https://data.sec.gov/api/xbrl/frames/us-gaap/Revenues/USD/CY2025.json"]);
    expect(store.entries[0]?.requestKey).toBe(secFrameKey("Revenues", "USD", "CY2025"));
    await expect(fetchSecFrame(options, "Revenues", "USD", "2025")).rejects.toThrow(ProviderError);
  });
});

describe("SEC listings", () => {
  it("reads ticker and exchange for each filer, in SEC's documented shape (made-up filers)", () => {
    const body = '{"fields":["cik","name","ticker","exchange"],"data":[[1,"Example Widgets Inc.","exw","Nasdaq"],[22,"Made Up Corp","MUC",null]]}';
    expect(parseSecTickersExchange({ body })).toEqual([
      { cik: "1", name: "Example Widgets Inc.", ticker: "EXW", exchange: "Nasdaq" },
      { cik: "22", name: "Made Up Corp", ticker: "MUC", exchange: null },
    ]);
    expect(() => parseSecTickersExchange({ body: '{"fields":["cik"],"data":[]}' })).toThrow(ProviderError);
  });
});

describe("parseSecQuarters", () => {
  // Made-up company.
  const q = (start: string, end: string, val: number, accn: string, fy: number, fp: string, filed: string, form = "10-Q") => ({ start, end, val, accn, fy, fp, form, filed });
  const body = (tags: Record<string, object[]>) => ({ body: JSON.stringify({ cik: 1, entityName: "EXAMPLE INC", facts: { "us-gaap": Object.fromEntries(Object.entries(tags).map(([t, USD]) => [t, { units: { USD } }])) } }) });

  it("reads single quarters, not the year to date, and labels each from its own report", () => {
    const out = parseSecQuarters(
      body({
        Revenues: [
          q("2025-04-01", "2025-06-30", 100, "a", 2025, "Q2", "2025-08-01"),
          q("2025-01-01", "2025-06-30", 190, "a", 2025, "Q2", "2025-08-01"),
          q("2026-04-01", "2026-06-30", 130, "b", 2026, "Q2", "2026-08-01"),
          // The year-earlier figure as restated in the later report: newer figure, same label.
          q("2025-04-01", "2025-06-30", 101, "b", 2026, "Q2", "2026-08-01"),
          q("2025-01-01", "2025-12-31", 420, "c", 2025, "FY", "2026-02-01", "10-K"),
        ],
        OperatingIncomeLoss: [q("2026-04-01", "2026-06-30", -5, "b", 2026, "Q2", "2026-08-01")],
      }),
    );
    expect(out.map((s) => [s.fiscalPeriod, s.periodEnd, s.periodLength, values(s)])).toEqual([
      ["Q2 FY2025", "2025-06-30", "quarter", { revenue: "101" }],
      ["Q2 FY2026", "2026-06-30", "quarter", { revenue: "130", operating_income: "-5" }],
    ]);
  });

  it("keeps about three years, and gives nothing for a company without quarterly reports", () => {
    const old = q("2020-04-01", "2020-06-30", 50, "z", 2020, "Q2", "2020-08-01");
    expect(parseSecQuarters(body({ Revenues: [old, q("2026-04-01", "2026-06-30", 130, "b", 2026, "Q2", "2026-08-01")] }))).toHaveLength(1);
    expect(parseSecQuarters(body({ Revenues: [q("2025-01-01", "2025-12-31", 420, "c", 2025, "FY", "2026-02-01", "10-K")] }))).toEqual([]);
  });
});
