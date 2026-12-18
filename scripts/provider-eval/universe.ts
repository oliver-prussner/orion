/**
 * The A6 evaluation sample: 10 ASX and 5 US companies (ROADMAP A6, issue #19).
 * Large, liquid names with long histories, chosen so the figures are easy to
 * check against published annual reports. Not a recommendation.
 */
export interface EvalCompany {
  readonly name: string;
  readonly exchange: "ASX" | "US";
  /** EODHD symbol, e.g. "BHP.AU". */
  readonly eodhd: string;
  /** SEC Central Index Key, US companies only. */
  readonly cik?: number;
}

export const EVAL_UNIVERSE: readonly EvalCompany[] = [
  { name: "BHP Group", exchange: "ASX", eodhd: "BHP.AU" },
  { name: "Commonwealth Bank of Australia", exchange: "ASX", eodhd: "CBA.AU" },
  { name: "CSL", exchange: "ASX", eodhd: "CSL.AU" },
  { name: "Wesfarmers", exchange: "ASX", eodhd: "WES.AU" },
  { name: "Woolworths Group", exchange: "ASX", eodhd: "WOW.AU" },
  { name: "Macquarie Group", exchange: "ASX", eodhd: "MQG.AU" },
  { name: "Telstra Group", exchange: "ASX", eodhd: "TLS.AU" },
  { name: "Fortescue", exchange: "ASX", eodhd: "FMG.AU" },
  { name: "Rio Tinto", exchange: "ASX", eodhd: "RIO.AU" },
  { name: "Goodman Group", exchange: "ASX", eodhd: "GMG.AU" },
  { name: "Apple", exchange: "US", eodhd: "AAPL.US", cik: 320193 },
  { name: "Microsoft", exchange: "US", eodhd: "MSFT.US", cik: 789019 },
  { name: "Coca-Cola", exchange: "US", eodhd: "KO.US", cik: 21344 },
  { name: "Johnson & Johnson", exchange: "US", eodhd: "JNJ.US", cik: 200406 },
  { name: "Procter & Gamble", exchange: "US", eodhd: "PG.US", cik: 80424 },
];

/** SEC XBRL concepts compared with each US annual report. */
export const SEC_CONCEPTS = [
  "Revenues",
  "RevenueFromContractWithCustomerExcludingAssessedTax",
  "NetIncomeLoss",
  "Assets",
  "StockholdersEquity",
  "NetCashProvidedByUsedInOperatingActivities",
] as const;

/** Concepts kept in the recorded SEC sample used by the adapter tests. */
export const SEC_SAMPLE_CONCEPTS = [
  ...SEC_CONCEPTS,
  "CostOfGoodsAndServicesSold",
  "OperatingIncomeLoss",
  "Liabilities",
  "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
  "CashAndCashEquivalentsAtCarryingValue",
  "PaymentsToAcquirePropertyPlantAndEquipment",
  "PaymentsOfDividends",
  "EarningsPerShareDiluted",
  // Lines added for valuation and ratios (B6, issue #38).
  "InterestExpense",
  "InterestExpenseNonoperating",
  "InterestExpenseDebt",
  "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
  "IncomeTaxExpenseBenefit",
  "WeightedAverageNumberOfDilutedSharesOutstanding",
  "AssetsCurrent",
  "LiabilitiesCurrent",
  "DebtCurrent",
  "LongTermDebtCurrent",
  "LongTermDebtNoncurrent",
  "LongTermDebtAndCapitalLeaseObligations",
  "LongTermDebtAndCapitalLeaseObligationsCurrent",
  "CommercialPaper",
  "ShortTermBorrowings",
  "OtherShortTermBorrowings",
  "DepreciationDepletionAndAmortization",
  "DepreciationAndAmortization",
] as const;
