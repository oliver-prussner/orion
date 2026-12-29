/**
 * How many US companies does each figure of the discovery universe reach, and
 * which other SEC tags would reach more? Companies tag the same line in many
 * ways, and a missing line quietly drops out of the pre-screen: a company
 * whose debt is under a tag Orion does not read is not marked down for it.
 * Skipped in normal test runs; the "Backtest" workflow, part "revenue", runs
 * it by hand. Prints counts only, never a company.
 */
import { describe, expect, it } from "vitest";
import { SEC_REVENUE_TAGS, toDecimal, totalRevenueTag, type Decimal } from "@/core/finance";
import { fetchSecFrame, InMemoryRawResponseStore } from "@/core/marketdata";
import { UNIVERSE_CONCEPTS } from "@/core/research/universe";
import { userAgent } from "./sec-frames";

const YEAR = 2025;
const CANDIDATES: Record<string, readonly string[]> = {
  long_term_debt: [
    "LongTermDebtAndCapitalLeaseObligations", "LongTermDebt", "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities", "SeniorLongTermNotes", "SeniorNotes", "LongTermLineOfCredit",
    "LongTermNotesPayable", "LongTermNotesAndLoans", "LongTermLoansPayable", "LongTermLoansFromBank", "SecuredLongTermDebt", "SecuredDebt", "UnsecuredLongTermDebt", "UnsecuredDebt", "ConvertibleLongTermNotesPayable",
    "ConvertibleNotesPayableNoncurrent", "ConvertibleDebtNoncurrent", "OtherLongTermDebtNoncurrent", "NotesPayable", "LineOfCredit", "DebtLongtermAndShorttermCombinedAmount", "DebtInstrumentCarryingAmount", "DebtInstrumentFaceAmount",
  ],
  capital_expenditure: [
    "PaymentsToAcquireOtherPropertyPlantAndEquipment", "PaymentsToAcquireOilAndGasPropertyAndEquipment", "PaymentsToExploreAndDevelopOilAndGasProperties", "PaymentsToAcquireMachineryAndEquipment",
    "PaymentsForCapitalImprovements", "PaymentsToAcquirePropertyPlantAndEquipmentAndIntangibleAssets", "PaymentsToAcquireOtherProductiveAssets", "PaymentsToAcquireAndDevelopRealEstate", "PaymentsToAcquireMiningAssets",
  ],
  shareholders_equity: ["StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", "PartnersCapital", "MembersEquity"],
  net_income: ["ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"],
  cash: ["CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "Cash", "CashCashEquivalentsAndShortTermInvestments"],
  operating_cash_flow: ["NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"],
  diluted_shares: ["WeightedAverageNumberOfShareOutstandingBasicAndDiluted", "WeightedAverageNumberOfSharesOutstandingBasic"],
};
const INTEREST = ["InterestExpense", "InterestExpenseNonoperating", "InterestExpenseDebt", "InterestPaidNet"];

/** Tags for one kind of long-term borrowing each. A company with no tag for the whole can still have these. */
const LONG_TERM_PARTS = [
  "ConvertibleLongTermNotesPayable", "ConvertibleNotesPayableNoncurrent", "ConvertibleDebtNoncurrent", "SeniorLongTermNotes", "LongTermNotesPayable", "LongTermNotesAndLoans", "LongTermLoansPayable",
  "LongTermLoansFromBank", "LongTermLineOfCredit", "SecuredLongTermDebt", "UnsecuredLongTermDebt", "OtherLongTermDebtNoncurrent",
];
const CURRENT_WHOLE = ["DebtCurrent", "LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent", "ShortTermBorrowings"];

describe.skipIf(!process.env.RUN_REVENUE_TAGS)("SEC tag coverage", () => {
  it("counts the companies each tag reaches", { timeout: 600_000 }, async () => {
    const store = new InMemoryRawResponseStore();
    const frame = async (concept: string, unit: "USD" | "shares", period: string): Promise<Map<string, Decimal>> => {
      await new Promise((resolve) => setTimeout(resolve, 150)); // SEC limit: 10 requests a second.
      try {
        const { data } = await fetchSecFrame({ store, userAgent }, concept, unit, period);
        return new Map(data.rows.map((r) => [r.cik, r.value]));
      } catch (error) {
        console.log(`${concept} ${period} not read: ${error instanceof Error ? error.message : String(error)}`);
        return new Map();
      }
    };
    const revenue = new Map<string, Map<string, Decimal>>();
    for (const tag of SEC_REVENUE_TAGS) revenue.set(tag, await frame(tag, "USD", `CY${YEAR}`));
    const all = new Set([...revenue.values()].flatMap((m) => [...m.keys()]));
    const companies = [...all].filter((cik) => {
      const at = (tag: string) => revenue.get(tag)?.get(cik);
      return at(totalRevenueTag(at)!)!.greaterThanOrEqualTo(toDecimal("100000000"));
    });
    console.log(`${companies.length} companies with sales of US$100m or more in CY${YEAR}.`);
    const interest: Map<string, Decimal>[] = [];
    for (const tag of INTEREST) interest.push(await frame(tag, "USD", `CY${YEAR}`));
    const paysInterest = (cik: string) => interest.some((m) => m.get(cik)?.greaterThan(1_000_000));

    for (const c of UNIVERSE_CONCEPTS.filter((x) => x.metric !== "revenue")) {
      const period = c.instant ? `CY${YEAR}Q4I` : `CY${YEAR}`;
      const reached = new Set<string>();
      for (const tag of [...c.concepts, ...(CANDIDATES[c.metric] ?? [])]) {
        const rows = await frame(tag, c.unit ?? "USD", period);
        const has = companies.filter((cik) => rows.has(cik));
        const more = has.filter((cik) => !reached.has(cik));
        for (const cik of more) reached.add(cik);
        console.log(`  ${c.metric} ${tag}${c.concepts.includes(tag) ? " (read today)" : ""}: ${has.length} companies, ${more.length} not reached by the tags above; ${companies.length - reached.size} still without`);
      }
      if (c.metric === "long_term_debt") console.log(`  long_term_debt: ${companies.filter((cik) => !reached.has(cik) && paysInterest(cik)).length} of those still without paid over US$1m of interest`);
    }

    // Cash given only in the cash flow statement, where the total holds restricted cash too: does the total less the
    // restricted cash a company names give its cash line, where it gives both?
    const at = `CY${YEAR}Q4I`;
    const [cash, cashTotal, currentAssets] = [await frame("CashAndCashEquivalentsAtCarryingValue", "USD", at), await frame("CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "USD", at), await frame("AssetsCurrent", "USD", at)];
    const restricted: Map<string, Decimal>[] = [];
    for (const tag of ["RestrictedCashCurrent", "RestrictedCashNoncurrent", "RestrictedCashAndCashEquivalentsAtCarryingValue", "RestrictedCashAndCashEquivalentsNoncurrent", "RestrictedCash", "RestrictedCashAndCashEquivalents"]) restricted.push(await frame(tag, "USD", at));
    const held = (cik: string) => restricted.flatMap((m) => m.get(cik) ?? []);
    const near = (a: Decimal, b: Decimal, within: string) => a.minus(b).abs().lessThanOrEqualTo(b.abs().times(within));
    const both = companies.filter((cik) => cash.get(cik)?.greaterThan(0) && cashTotal.has(cik) && currentAssets.has(cik));
    for (const named of [false, true]) {
      const some = both.filter((cik) => held(cik).length > 0 === named);
      const plain = (within: string) => some.filter((cik) => near(cashTotal.get(cik)!, cash.get(cik)!, within)).length;
      const less = (within: string) => some.filter((cik) => near(held(cik).reduce((n, x) => n.minus(x), cashTotal.get(cik)!), cash.get(cik)!, within)).length;
      console.log(`  cash, ${named ? "restricted cash named" : "no restricted cash named"}: ${some.length} give both; the total is within 1% of cash for ${plain("0.01")}, within 10% for ${plain("0.1")}; less restricted cash, within 1% for ${less("0.01")}, within 10% for ${less("0.1")}`);
    }
    const only = companies.filter((cik) => !cash.has(cik) && cashTotal.has(cik));
    console.log(`  cash: ${only.length} give only the total; ${only.filter((cik) => currentAssets.has(cik)).length} of them have current assets, ${only.filter((cik) => currentAssets.has(cik) && held(cik).length > 0).length} of those name restricted cash`);

    // Long-term debt given only in parts: how often, and is the sum of the parts the whole where a company gives both?
    const instant = `CY${YEAR}Q4I`;
    const read = async (tags: readonly string[]) => {
      const frames: Map<string, Decimal>[] = [];
      for (const tag of tags) frames.push(await frame(tag, "USD", instant));
      return frames;
    };
    const [whole, total, parts, current] = [await read(["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations"]), await read(["LongTermDebt"]), await read(LONG_TERM_PARTS), await read(CURRENT_WHOLE)];
    const [liabilities, currentLiabilities] = [await frame("Liabilities", "USD", instant), await frame("LiabilitiesCurrent", "USD", instant)];
    const values = (frames: Map<string, Decimal>[], cik: string) => frames.map((f) => f.get(cik)).filter((v): v is Decimal => v !== undefined && !v.isZero());
    const add = (list: Decimal[]) => list.reduce((a, b) => a.plus(b), toDecimal(0));
    const without = companies.filter((cik) => ![...whole, ...total].some((f) => f.has(cik)));
    const inParts = without.filter((cik) => values(parts, cik).length > 0);
    console.log(`  ${without.length} companies give no whole long-term debt; ${without.filter((c) => values(current, c).length > 0).length} of them give current debt, so their debt reads too low if they have more.`);
    console.log(`  ${inParts.length} of them give parts of it: ${[1, 2, 3].map((n) => `${n}${n === 3 ? "+" : ""} tags ${inParts.filter((c) => (n === 3 ? values(parts, c).length >= 3 : values(parts, c).length === n)).length}`).join(", ")}; ${inParts.filter((c) => values(current, c).length > 0).length} also give current debt.`);
    const room = inParts.filter((c) => liabilities.has(c) && currentLiabilities.has(c));
    console.log(`  the parts add up to more than liabilities due after a year in ${room.filter((c) => add(values(parts, c)).greaterThan(liabilities.get(c)!.minus(currentLiabilities.get(c)!))).length} of ${room.length}.`);
    LONG_TERM_PARTS.forEach((tag, i) => console.log(`    ${tag}: ${inParts.filter((c) => values([parts[i]!], c).length > 0).length} (alone ${inParts.filter((c) => values([parts[i]!], c).length > 0 && values(parts, c).length === 1).length})`));
    for (const n of [1, 2]) {
      const both = companies.filter((c) => values([whole[0]!], c).length > 0 && values(parts, c).length === n);
      const share = (test: (ratio: Decimal) => boolean) => both.filter((c) => test(add(values(parts, c)).dividedBy(values([whole[0]!], c)[0]!))).length;
      console.log(`  ${both.length} companies give the whole and ${n} part tag(s): sum within 5% of the whole ${share((r) => r.greaterThanOrEqualTo("0.95") && r.lessThanOrEqualTo("1.05"))}, below ${share((r) => r.lessThan("0.95"))}, above ${share((r) => r.greaterThan("1.05"))}.`);
    }

    // No borrowings at all under the tags read today: which tag for all of a company's debt stands in, judged on companies that give both?
    const soon = await read(["DebtCurrent", "LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent", "CommercialPaper", "ShortTermBorrowings", "OtherShortTermBorrowings"]);
    const first = (frames: Map<string, Decimal>[], cik: string) => frames.map((f) => f.get(cik)).find((v) => v !== undefined);
    const nothing = companies.filter((c) => ![...whole, ...total, ...soon.slice(0, 3)].some((f) => f.has(c)) && values(parts, c).length !== 1);
    console.log(`  ${nothing.length} companies give no borrowings under the tags read today; ${nothing.filter(paysInterest).length} of them paid over US$1m of interest, ${nothing.filter((c) => !interest.some((m) => m.get(c)?.greaterThan(0))).length} give no interest at all, ${nothing.filter((c) => currentLiabilities.has(c)).length} have current liabilities (so are not banks).`);
    const reachedAll = new Set<string>();
    for (const tag of ["DebtLongtermAndShorttermCombinedAmount", "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities", "NotesPayable", "NotesAndLoansPayable", "LoansPayable", "LoansPayableToBank", "LineOfCredit", "SecuredDebt", "UnsecuredDebt", "SeniorNotes", "ConvertibleNotesPayable", "ConvertibleDebt", "OtherBorrowings", "DebtInstrumentCarryingAmount", "LongTermDebtFairValue", "DebtInstrumentFaceAmount"]) {
      const f = await frame(tag, "USD", instant);
      const has = nothing.filter((c) => f.has(c) && currentLiabilities.has(c));
      const more = has.filter((c) => !reachedAll.has(c));
      for (const c of more) reachedAll.add(c);
      const known = (c: string) => { const later = first(whole, c); return later && later.plus(first([soon[0]!, soon[1]!, soon[2]!], c) ?? 0); };
      const both = companies.filter((c) => f.get(c)?.greaterThan(0) && known(c)?.greaterThan(0));
      const within = (low: string, high: string) => both.filter((c) => { const r = f.get(c)!.dividedBy(known(c)!); return r.greaterThanOrEqualTo(low) && r.lessThanOrEqualTo(high); }).length;
      console.log(`    all debt ${tag}: ${has.length} companies (${has.filter((c) => f.get(c)!.isZero()).length} say zero), ${more.length} not reached above; both given by ${both.length}: within 5% ${within("0.95", "1.05")}, within 15% ${within("0.85", "1.15")}, under half ${within("0", "0.5")}`);
    }

    // Profit before tax: companies that give none, and whether profit after tax plus the tax gives it, judged on companies that do.
    {
      const y = `CY${YEAR}`;
      const names = ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesForeign", "IncomeTaxExpenseBenefit", "NetIncomeLoss", "ProfitLoss", "IncomeLossFromContinuingOperations", "IncomeLossFromDiscontinuedOperationsNetOfTax", "IncomeLossFromEquityMethodInvestments"] as const;
      const f = new Map<string, Map<string, Decimal>>();
      for (const name of names) f.set(name, await frame(name, "USD", y));
      const g = (i: number, c: string) => f.get(names[i]!)!.get(c);
      const given = (c: string) => g(0, c) ?? g(1, c);
      const zero = toDecimal(0);
      const after = (c: string) => g(6, c) ?? g(5, c);
      const sums: [string, (c: string) => Decimal | undefined][] = [
        ["home plus foreign", (c) => { const [a, b] = [g(2, c), g(3, c)]; return a && b && a.plus(b); }],
        ["profit plus tax", (c) => { const [a, t] = [after(c), g(4, c)]; return a && t && a.plus(t); }],
        ["profit plus tax, less discontinued operations", (c) => { const [a, t] = [g(7, c) ?? after(c)?.minus(g(8, c) ?? zero), g(4, c)]; return a && t && a.plus(t); }],
        ["profit plus tax, only without discontinued operations or associates", (c) => { const [a, t] = [after(c), g(4, c)]; return a && t && !g(8, c) && !g(9, c) ? a.plus(t) : undefined; }],
      ];
      const lacks = companies.filter((c) => !given(c));
      console.log(`  profit before tax: ${lacks.length} companies give none, ${lacks.filter((c) => currentLiabilities.has(c)).length} of them not banks`);
      for (const [what, sum] of sums) {
        const both = companies.filter((c) => given(c) && !given(c)!.isZero() && sum(c));
        const off = (within: string) => both.filter((c) => sum(c)!.minus(given(c)!).abs().lessThanOrEqualTo(given(c)!.abs().times(within))).length;
        console.log(`    before tax, ${what}: gives it for ${lacks.filter((c) => sum(c)).length}; where both are given (${both.length}) within 1% ${off("0.01")}, 5% ${off("0.05")}, 20% ${off("0.2")}`);
      }
    }

    // Operating profit: companies that print none, and which sum gives it, judged on companies that do.
    {
      const y = `CY${YEAR}`;
      const names = ["OperatingIncomeLoss", "CostsAndExpenses", "OperatingExpenses", "GrossProfit", "NonoperatingIncomeExpense", "InvestmentIncomeInterest", "OtherNonoperatingIncomeExpense", "IncomeLossFromEquityMethodInvestments", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments", "InterestExpense", "InterestExpenseNonoperating"] as const;
      const f = new Map<string, Map<string, Decimal>>();
      for (const name of names) f.set(name, await frame(name, "USD", y));
      const g = (name: (typeof names)[number], c: string) => f.get(name)!.get(c);
      const sales = (c: string) => { const at2 = (tag: string) => revenue.get(tag)?.get(c); return at2(totalRevenueTag(at2)!)!; };
      const pretax = (c: string) => g(names[8], c) ?? g(names[9], c);
      const paid = (c: string) => g("InterestExpense", c) ?? g("InterestExpenseNonoperating", c);
      const zero = toDecimal(0);
      const sums: [string, (c: string) => Decimal | undefined][] = [
        ["sales less costs and expenses", (c) => { const x = g("CostsAndExpenses", c); return x && sales(c).minus(x); }],
        ["sales less costs and expenses, no interest inside", (c) => { const [x, p] = [g("CostsAndExpenses", c), pretax(c)]; return x && p && !sales(c).minus(x).minus(p).abs().lessThan(sales(c).times("0.001")) ? sales(c).minus(x) : undefined; }],
        ["gross profit less operating expenses", (c) => { const [x, z] = [g("GrossProfit", c), g("OperatingExpenses", c)]; return x && z && x.minus(z); }],
        ["profit before tax less all non-operating items", (c) => { const [p, z] = [pretax(c), g("NonoperatingIncomeExpense", c)]; return p && z && p.minus(z); }],
        ["profit before tax plus interest expense", (c) => { const [p, z] = [pretax(c), paid(c)]; return p && z && p.plus(z); }],
        ["profit before tax plus interest, less interest income, other items and associates", (c) => { const [p, z] = [pretax(c), paid(c)]; return p && z && p.plus(z).minus(g("InvestmentIncomeInterest", c) ?? zero).minus(g("OtherNonoperatingIncomeExpense", c) ?? zero).minus(g("IncomeLossFromEquityMethodInvestments", c) ?? zero); }],
      ];
      const lacks = companies.filter((c) => !g("OperatingIncomeLoss", c));
      const nonBank = lacks.filter((c) => currentLiabilities.has(c));
      console.log(`  operating profit: ${lacks.length} companies print none, ${nonBank.length} of them with current liabilities (not banks)`);
      for (const [what, sum] of sums) {
        const both = companies.filter((c) => g("OperatingIncomeLoss", c) && sum(c));
        const off = (within: string) => both.filter((c) => sum(c)!.minus(g("OperatingIncomeLoss", c)!).abs().lessThanOrEqualTo(sales(c).times(within))).length;
        console.log(`    ${what}: gives it for ${nonBank.filter((c) => sum(c)).length} of the ${nonBank.length}; where both are given (${both.length}) within 0.1% of sales ${off("0.001")}, 1% ${off("0.01")}, 2% ${off("0.02")}, 5% ${off("0.05")}`);
      }
    }

    // Interest expense: which other tag stands in for it, judged on companies that give both?
    const year = `CY${YEAR}`;
    const [known, profit] = [interest.slice(0, 3), await frame("OperatingIncomeLoss", "USD", year)];
    const expense = (cik: string) => known.map((f) => f.get(cik)).find((v) => v !== undefined);
    const lacking = companies.filter((c) => expense(c) === undefined);
    console.log(`  ${lacking.length} companies give no interest expense under the tags read today.`);
    const reachedBy = new Set<string>();
    for (const tag of ["InterestExpenseOperating", "InterestExpenseOther", "InterestAndDebtExpense", "InterestExpenseLongTermDebt", "InterestExpenseBorrowings", "InterestCostsIncurred", "InterestPaidNet", "InterestPaid", "FinancingInterestExpense"]) {
      const f = await frame(tag, "USD", year);
      const more = lacking.filter((c) => f.has(c) && !reachedBy.has(c));
      for (const c of more) reachedBy.add(c);
      const both = companies.filter((c) => f.get(c)?.greaterThan(0) && expense(c)?.greaterThan(0));
      const within = (low: string, high: string) => both.filter((c) => { const r = f.get(c)!.dividedBy(expense(c)!); return r.greaterThanOrEqualTo(low) && r.lessThanOrEqualTo(high); }).length;
      // Cover is scored between about 2 and 15 times; what matters is whether the stand-in puts a company on the same side of 5.
      const judged = both.filter((c) => profit.get(c)?.greaterThan(0));
      const same = judged.filter((c) => profit.get(c)!.dividedBy(f.get(c)!).greaterThan(5) === profit.get(c)!.dividedBy(expense(c)!).greaterThan(5)).length;
      console.log(`    ${tag}: reaches ${more.length} more; both given by ${both.length}: within 10% ${within("0.9", "1.1")}, within 25% ${within("0.75", "1.25")}, under half ${within("0", "0.5")}; cover on the same side of 5 for ${same} of ${judged.length}`);
    }

    // Write-downs: which tags give them, and does the depreciation line already hold them (then adding them back counts twice)?
    const [ebit, before, ...depreciation] = [profit, await frame("DepreciationDepletionAndAmortization", "USD", `CY${YEAR - 1}`), await frame("DepreciationDepletionAndAmortization", "USD", year), await frame("DepreciationAndAmortization", "USD", year), await frame("DepreciationAmortizationAndAccretionNet", "USD", year)];
    const seen = new Set<string>();
    for (const tag of ["GoodwillAndIntangibleAssetImpairment", "GoodwillImpairmentLoss", "AssetImpairmentCharges", "ImpairmentOfLongLivedAssetsHeldForUse", "ImpairmentOfIntangibleAssetsExcludingGoodwill", "ImpairmentOfIntangibleAssetsIndefinitelivedExcludingGoodwill", "ImpairmentOfIntangibleAssetsFinitelived", "OperatingLeaseImpairmentLoss", "RestructuringSettlementAndImpairmentProvisions", "DepreciationAmortizationAndImpairment"]) {
      const f = await frame(tag, "USD", year);
      const has = companies.filter((c) => f.get(c)?.greaterThan(0));
      const more = has.filter((c) => !seen.has(c));
      for (const c of more) seen.add(c);
      const da = (c: string) => depreciation.map((d) => d.get(c)).find((v) => v !== undefined);
      const flips = has.filter((c) => da(c) && ebit.get(c) && !ebit.get(c)!.plus(da(c)!).greaterThan(0) && ebit.get(c)!.plus(da(c)!).plus(f.get(c)!).greaterThan(0));
      // Large enough to show in the depreciation line: at least 30% of last year's.
      const large = has.filter((c) => before.get(c)?.greaterThan(0) && depreciation[0]!.get(c) && f.get(c)!.greaterThan(before.get(c)!.times("0.3")));
      const inside = large.filter((c) => depreciation[0]!.get(c)!.greaterThanOrEqualTo(before.get(c)!.times("0.9").plus(f.get(c)!.times("0.9"))));
      const loss = large.filter((c) => ebit.get(c)?.isNegative());
      console.log(`    write-down ${tag}: ${has.length} companies, ${more.length} not reached above; turns EBITDA from below zero to above for ${flips.length}; of ${large.length} large ones the depreciation line rose by as much in ${inside.length}; operating loss in ${loss.length}`);
    }
    expect(companies.length).toBeGreaterThan(0);
  });
});
