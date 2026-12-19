import type { StatementsFile } from "../file";

/** A made-up company with invented, hand-balanced figures (thousands of AUD), for tests and examples. */
export const exampleStatementsFile = (): StatementsFile => ({
  format: "orion-statements",
  version: 1,
  company: {
    exchange: "ASX",
    code: "ZZX",
    name: "Example Ltd",
  },
  source: {
    title: "Example Ltd Annual Report 2026",
    publisher: "Example Ltd",
    url: "https://example.com/annual-report-2026.pdf",
    publishedOn: "2026-08-20",
    retrievedOn: "2026-12-19",
  },
  accountingStandard: "ifrs",
  currency: "AUD",
  unit: "thousands",
  periods: [
    {
      fiscalPeriod: "FY2026",
      periodStart: "2025-07-01",
      periodEnd: "2026-06-30",
      page: 54,
      income: [
        {
          label: "Revenue from contracts with customers",
          code: "revenue",
          value: "41230",
        },
        {
          label: "Cost of sales",
          code: "cost_of_revenue",
          value: "20100",
        },
        {
          label: "Operating profit",
          code: "operating_income",
          value: "9000",
        },
        {
          label: "Finance costs",
          code: "interest_expense",
          value: "500",
        },
        {
          label: "Profit before income tax",
          code: "pretax_income",
          value: "8500",
        },
        {
          label: "Income tax expense",
          code: "income_tax",
          value: "2550",
        },
        {
          label: "Profit attributable to owners of Example Ltd",
          code: "net_income",
          value: "5950",
        },
        {
          label: "Weighted average number of shares (diluted)",
          code: "diluted_shares",
          value: "120000",
        },
      ],
      balanceSheet: [
        {
          label: "Cash and cash equivalents",
          code: "cash",
          value: "6000",
        },
        {
          label: "Total current assets",
          code: "current_assets",
          value: "15000",
        },
        {
          label: "Total assets",
          code: "total_assets",
          value: "98000",
        },
        {
          label: "Total current liabilities",
          code: "current_liabilities",
          value: "9000",
        },
        {
          label: "Borrowings (current)",
          code: "current_debt",
          value: "2000",
        },
        {
          label: "Borrowings (non-current)",
          code: "long_term_debt",
          value: "20000",
        },
        {
          label: "Total liabilities",
          code: "total_liabilities",
          value: "40000",
        },
        {
          label: "Equity attributable to owners of Example Ltd",
          code: "shareholders_equity",
          value: "58000",
        },
      ],
      cashFlow: [
        {
          label: "Net cash from operating activities",
          code: "operating_cash_flow",
          value: "8120",
        },
        {
          label: "Depreciation and amortisation",
          code: "depreciation_amortization",
          value: "3000",
        },
        {
          label: "Payments for property, plant and equipment",
          code: "capital_expenditure",
          value: "4000",
        },
        {
          label: "Dividends paid to shareholders",
          code: "dividends_paid",
          value: "2000",
        },
      ],
    },
    {
      fiscalPeriod: "FY2025",
      periodStart: "2024-07-01",
      periodEnd: "2025-06-30",
      page: 54,
      income: [
        {
          label: "Revenue from contracts with customers",
          code: "revenue",
          value: "38000",
        },
        {
          label: "Cost of sales",
          code: "cost_of_revenue",
          value: "19000",
        },
        {
          label: "Operating profit",
          code: "operating_income",
          value: "8000",
        },
        {
          label: "Finance costs",
          code: "interest_expense",
          value: "450",
        },
        {
          label: "Profit before income tax",
          code: "pretax_income",
          value: "7550",
        },
        {
          label: "Income tax expense",
          code: "income_tax",
          value: "2265",
        },
        {
          label: "Profit attributable to owners of Example Ltd",
          code: "net_income",
          value: "5285",
        },
        {
          label: "Weighted average number of shares (diluted)",
          code: "diluted_shares",
          value: "120000",
        },
      ],
      balanceSheet: [
        {
          label: "Cash and cash equivalents",
          code: "cash",
          value: "5000",
        },
        {
          label: "Total current assets",
          code: "current_assets",
          value: "13000",
        },
        {
          label: "Total assets",
          code: "total_assets",
          value: "90000",
        },
        {
          label: "Total current liabilities",
          code: "current_liabilities",
          value: "8500",
        },
        {
          label: "Borrowings (current)",
          code: "current_debt",
          value: "1500",
        },
        {
          label: "Borrowings (non-current)",
          code: "long_term_debt",
          value: "21000",
        },
        {
          label: "Total liabilities",
          code: "total_liabilities",
          value: "39000",
        },
        {
          label: "Equity attributable to owners of Example Ltd",
          code: "shareholders_equity",
          value: "51000",
        },
      ],
      cashFlow: [
        {
          label: "Net cash from operating activities",
          code: "operating_cash_flow",
          value: "7400",
        },
        {
          label: "Depreciation and amortisation",
          code: "depreciation_amortization",
          value: "2800",
        },
        {
          label: "Payments for property, plant and equipment",
          code: "capital_expenditure",
          value: "3600",
        },
        {
          label: "Dividends paid to shareholders",
          code: "dividends_paid",
          value: "1800",
        },
      ],
    },
  ],
});
