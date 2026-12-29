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
    expect(companies.length).toBeGreaterThan(0);
  });
});
