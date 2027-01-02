import type { ListingExchange } from "@/core/marketdata/exchanges";
import { STANDARD_LINES } from "@/core/finance";
import { MAX_STATEMENTS_FILE_BYTES, STATEMENT_UNITS, STATEMENTS_FILE_FORMAT, STATEMENTS_FILE_VERSION } from "./file";

/**
 * Instructions for copying a company's statements into an Orion statements
 * file in a Claude session (issue #188, D-018). ollie pastes them into Claude,
 * or Claude reads them through the Orion connector, then imports the file.
 */

export interface StatementsRequest {
  exchange: ListingExchange;
  code: string;
  name: string;
  /** Today's date in Sydney, used as the retrieval date. */
  asOf: string;
}

const STATEMENT_NAMES = { income: "income", balance_sheet: "balanceSheet", cash_flow: "cashFlow" } as const;

const codeLines = STANDARD_LINES.map((l) => `- \`${l.code}\` (${STATEMENT_NAMES[l.statement]}): ${l.label}. ${l.definition}`).join("\n");

export const STATEMENTS_INSTRUCTIONS = `You are copying a listed company's financial statements, exactly as reported, into a JSON file for Orion, a private investment research tool. Orion checks the file and computes every ratio itself. Accuracy matters more than anything else.

## Rules

- Copy figures only from the company's own annual report (or the audited financial statements lodged with the exchange or regulator). Never estimate, adjust, annualise or fill a gap from another source. If a figure is not in the report, leave the line out.
- Annual reports are long, and a web reader can stop before the financial statements. When it does, read them with Orion's \`read_report_pages\` from the company's own website.
- Exception for ASX companies: if ollie gives you Morningstar DatAnalysis's as-reported statements (from a State Library Victoria membership), you may copy from those instead of reading the whole report. Use DatAnalysis's as-reported (not standardised) figures, keep the \`source\` as the company's annual report the figures come from, with its own URL and publication date, and add \`"copiedVia": "morningstar_datanalysis"\`. Never mix figures from DatAnalysis and the report in one period without saying so.
- Use the consolidated statements, not the parent entity's.
- Copy each line's label exactly as printed and keep the report's sign: costs printed in brackets are negative numbers, except the lines below that Orion stores as positive amounts.
- Use one unit for the whole file (the report's own, usually thousands or millions) and plain numbers: no commas, brackets, currency signs or units in the values.
- Include the current year and the comparative year printed beside it. Add earlier years only from earlier annual reports, one file per report.
- Mark a line with a \`code\` only when it is that line. Leave \`code\` out for every other line. Do not mark subtotals that are not on the list.
- Amounts Orion stores as positive: cost of revenue, interest expense, income tax expense, capital expenditure (both lines), dividends paid, depreciation and amortisation. Write those as positive numbers even if the report shows them in brackets.
- Many Australian reports print no operating profit (EBIT) line. Then leave \`operating_income\` out and never work it out yourself; Orion does, from profit before tax, \`interest_expense\`, \`interest_income\` and \`investment_gains\`. Look in the notes for those three. Give all of them: when the report shows none of an item, write it with the value "0" and the label "None reported". Mark each separate gain or loss outside operations with \`investment_gains\`; Orion adds them up.
- Mark the profit or loss after tax of businesses sold, closed or being sold ("discontinued operations") with \`discontinued_operations\`, and a gain or loss on giving up control of them that is printed outside profit before tax as well; Orion adds them up. Costs, cash flow and \`net_income\` stay as printed.
- \`diluted_shares\` is in the file's unit too: 104,652,290 shares in a file in thousands is "104652.29". Take care when the report prints whole shares beside money in thousands or millions.
- Interest expense here includes interest on leases. When finance costs are printed as one line that is mostly interest, use that line.
- Mark every payment for software, other intangible assets, capitalised development, mine properties or capitalised exploration with \`other_capital_expenditure\`; Orion adds them up. Never mark businesses bought, or exploration the report charges to profit.
- Mark term deposits and short-term investments inside current assets with \`short_term_investments\`; Orion adds them up and counts them with cash. Leave the code off money the report says is restricted, and off shares in other companies.
- Mark write-downs of goodwill, software, plant or mines (impairment) with \`impairment\`, as a positive figure, on the income statement or its note. When the report prints them only together with restructuring or depreciation, take the figure from the cash flow note and keep the printed line without a code.
- When the company has no borrowings, write \`current_debt\` and \`long_term_debt\` with the value "0" and the label "None reported". Lease liabilities are not borrowings.
- \`shareholders_equity\` is equity attributable to the parent's shareholders, not total equity including non-controlling interests. Mark non-controlling (minority) interests with \`other_equity_claims\`.
- \`periodStart\` and \`periodEnd\` are the first and last days of the financial year, e.g. 2025-07-01 and 2026-06-30. A balance sheet uses its year's dates too.

## Line codes

${codeLines}

## File format

Return only the JSON, no commentary, saved as a .json file (at most ${MAX_STATEMENTS_FILE_BYTES / 1024} KB):

\`\`\`json
{
  "format": "${STATEMENTS_FILE_FORMAT}",
  "version": ${STATEMENTS_FILE_VERSION},
  "company": { "exchange": "ASX", "code": "XYZ", "name": "Example Ltd" },
  "source": {
    "title": "Example Ltd Annual Report 2026",
    "publisher": "Example Ltd",
    "url": "https://… link to the report itself …",
    "publishedOn": "2026-08-20",
    "retrievedOn": "2026-12-19"
  },
  "accountingStandard": "ifrs",
  "currency": "AUD",
  "unit": "thousands",
  "periods": [
    {
      "fiscalPeriod": "FY2026",
      "periodStart": "2025-07-01",
      "periodEnd": "2026-06-30",
      "page": 54,
      "income": [{ "label": "Revenue from contracts with customers", "code": "revenue", "value": "41230" }],
      "balanceSheet": [{ "label": "Total assets", "code": "total_assets", "value": "98000" }],
      "cashFlow": [{ "label": "Net cash from operating activities", "code": "operating_cash_flow", "value": "8120" }]
    }
  ]
}
\`\`\`

\`accountingStandard\` is one of ifrs (Australian Accounting Standards count as IFRS), us_gaap or other. \`unit\` is one of ${Object.keys(STATEMENT_UNITS).join(", ")}.`;

export function statementsSessionPrompt(request: StatementsRequest): string {
  return `${STATEMENTS_INSTRUCTIONS}

## This file

Company: ${request.name} (${request.exchange}:${request.code}). Use the most recent annual report published on or before ${request.asOf}, and ${request.asOf} as \`retrievedOn\`.`;
}
