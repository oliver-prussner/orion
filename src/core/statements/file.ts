import { LISTING_EXCHANGE_CODES } from "@/core/marketdata/exchanges";
import type { StandardLineCode } from "@/core/finance/statement-lines";
import { z } from "zod";
import {
  checkStatement,
  currency,
  periodLength,
  PeriodLengthError,
  plainDate,
  STANDARD_LINES,
  toDecimal,
  type CheckedLine,
  type PeriodLength,
  type StandardStatement,
} from "@/core/finance";
import type { AccountingStandard, FinancialStatement, StatementType } from "@/core/marketdata/types";

/**
 * The Orion statements file (issue #188, roadmap Stage B finish).
 *
 * No free source gives ASX companies' financial statements (D-030), so they
 * are copied from the company's own annual report in a Claude session, saved
 * as one JSON file in this format and imported into Orion, where they are
 * checked and stored next to SEC statements as company-reported data.
 */

export const STATEMENTS_FILE_FORMAT = "orion-statements";
export const STATEMENTS_FILE_VERSION = 1;
/** Imports above this size are refused before parsing (CLAUDE.md §6). */
export const MAX_STATEMENTS_FILE_BYTES = 512 * 1024;
/** The provider id statements imported from annual reports are stored under. */
export const COMPANY_REPORT_PROVIDER = "company-report";
/** Tools a statements file may have been copied through instead of reading the report itself. */
export const COPIED_VIA = ["morningstar_datanalysis"] as const;

export const STATEMENT_UNITS = { units: "1", thousands: "1000", millions: "1000000", billions: "1000000000" } as const;
export type StatementUnit = keyof typeof STATEMENT_UNITS;

const STANDARDS = ["ifrs", "us_gaap", "other"] as const satisfies readonly AccountingStandard[];
const CODES = STANDARD_LINES.map((l) => l.code) as [string, ...string[]];

const isoDate = z.iso.date({ message: "Use a date like 2026-06-30." });
const text = (max: number) => z.string().trim().min(1, "Must not be empty.").max(max);
/** A plain decimal number as text: digits, an optional minus sign and decimal point, no commas or brackets. */
const amount = z.string().regex(/^-?\d{1,18}(\.\d{1,8})?$/, 'Write amounts as plain numbers like "-1234.5" (no commas, brackets or units).');

const LineSchema = z.strictObject({
  /** The label exactly as the report prints it. */
  label: text(200),
  /** Orion's standard line code when the line is one of them; leave out otherwise. */
  code: z.enum(CODES).optional(),
  value: amount,
});

const PeriodSchema = z.strictObject({
  /** The company's label, e.g. "FY2026". */
  fiscalPeriod: text(40),
  periodStart: isoDate,
  periodEnd: isoDate,
  /** Page of the report the statements are on, if known. */
  page: z.int().positive().optional(),
  income: z.array(LineSchema).max(200).default([]),
  balanceSheet: z.array(LineSchema).max(200).default([]),
  cashFlow: z.array(LineSchema).max(200).default([]),
});

export const StatementsFileSchema = z.strictObject({
  format: z.literal(STATEMENTS_FILE_FORMAT),
  version: z.literal(STATEMENTS_FILE_VERSION),
  company: z.strictObject({
    exchange: z.enum(LISTING_EXCHANGE_CODES),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9.\-]{1,10}$/, "Use the ticker, e.g. WA1."),
    name: text(200),
  }),
  source: z.strictObject({
    /** The annual report (or other filing) the figures were copied from. */
    title: text(300),
    publisher: text(200),
    url: z.url({ protocol: /^https?$/, message: "Give the report's web address (http or https)." }).max(2000),
    publishedOn: isoDate.optional(),
    retrievedOn: isoDate,
  }),
  /**
   * Where the figures were read, when not straight from the report (issue #255):
   * Morningstar DatAnalysis's as-reported statements, used through a library
   * card. The source stays the company's report; this records the route.
   */
  copiedVia: z.enum(COPIED_VIA).optional(),
  accountingStandard: z.enum(STANDARDS),
  currency: z.string().regex(/^[A-Z]{3}$/, "Use a currency code like AUD."),
  unit: z.enum(Object.keys(STATEMENT_UNITS) as [StatementUnit, ...StatementUnit[]]),
  periods: z.array(PeriodSchema).min(1, "Add at least one period.").max(20),
});

export type StatementsFile = z.infer<typeof StatementsFileSchema>;

export type StatementsFileResult =
  | { ok: true; file: StatementsFile; statements: FinancialStatement[]; warnings: string[] }
  | { ok: false; errors: string[] };

const PARTS: { key: "income" | "balanceSheet" | "cashFlow"; type: StatementType & StandardStatement }[] = [
  { key: "income", type: "income" },
  { key: "balanceSheet", type: "balance_sheet" },
  { key: "cashFlow", type: "cash_flow" },
];

function issuePath(path: readonly PropertyKey[]): string {
  return path.map((p) => (typeof p === "number" ? `[${p}]` : `.${String(p)}`)).join("").replace(/^\./, "");
}

/** Lines a report can print in several parts. */
const ADDED_UP = ["investment_gains", "discontinued_operations", "other_capital_expenditure", "short_term_investments", "impairment"] as const satisfies readonly StandardLineCode[];

/**
 * A report can print several gains outside operations, or several payments for
 * lasting assets other than property. Each printed line is
 * kept as it is, and Orion adds them into one coded line (one per statement),
 * so the person copying never has to.
 */
function addUp(code: StandardLineCode, lines: CheckedLine[]): CheckedLine[] {
  const parts = lines.filter((l) => l.code === code);
  if (parts.length < 2) return lines;
  const total = parts.reduce((sum, l) => sum.plus(l.value), toDecimal(0));
  return [
    ...lines.map((l) => (l.code === code ? { ...l, code: null } : l)),
    { label: `Total added up by Orion: ${parts.map((l) => l.label).join(" + ")}`, code, value: total },
  ];
}

/** Parses and checks a statements file; returns Orion's statements or every problem found. */
export function parseStatementsFile(raw: string): StatementsFileResult {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, errors: ["The file is not valid JSON."] };
  }
  const parsed = StatementsFileSchema.safeParse(json);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map((i) => `${issuePath(i.path) || "file"}: ${i.message}`) };
  const file = parsed.data;

  const errors: string[] = [];
  const warnings: string[] = [];
  let code: ReturnType<typeof currency>;
  try {
    code = currency(file.currency);
  } catch {
    return { ok: false, errors: [`currency: ${file.currency} is not a currency Orion knows.`] };
  }
  const unit = toDecimal(STATEMENT_UNITS[file.unit]);
  const statements: FinancialStatement[] = [];
  const seenEnds = new Set<string>();

  for (const period of file.periods) {
    const label = period.fiscalPeriod;
    if (seenEnds.has(period.periodEnd)) errors.push(`${label}: another period also ends on ${period.periodEnd}.`);
    seenEnds.add(period.periodEnd);
    const start = plainDate(period.periodStart);
    const end = plainDate(period.periodEnd);
    let length: PeriodLength;
    try {
      length = periodLength(start, end);
    } catch (error) {
      if (!(error instanceof PeriodLengthError)) throw error;
      errors.push(`${label}: ${error.message}`);
      continue;
    }
    if (file.source.publishedOn && file.source.publishedOn < period.periodEnd) {
      errors.push(`${label}: the period ends after the report was published (${file.source.publishedOn}).`);
    }
    if (PARTS.every((p) => period[p.key].length === 0)) {
      errors.push(`${label}: has no statements.`);
      continue;
    }
    for (const part of PARTS) {
      const lines = period[part.key];
      if (lines.length === 0) {
        warnings.push(`${label}: no ${part.type.replace("_", " ")} lines.`);
        continue;
      }
      const checked = ADDED_UP.reduce<ReturnType<typeof addUp>>((all, code) => addUp(code, all), lines.map((l) => ({ label: l.label, code: l.code ?? null, value: toDecimal(l.value) })));
      const result = checkStatement({ type: part.type, fiscalPeriod: label, unit, lines: checked });
      errors.push(...result.errors);
      warnings.push(...result.warnings);
      statements.push({
        type: part.type,
        fiscalPeriod: label,
        periodStart: start,
        periodEnd: end,
        periodLength: length,
        accountingStandard: file.accountingStandard,
        currency: code,
        unit,
        lineItems: checked,
      });
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  if (file.copiedVia === "morningstar_datanalysis") {
    warnings.push("Figures were copied through Morningstar DatAnalysis, not read from the report itself. Check a few totals (revenue, net profit, total assets, operating cash flow) against the annual report before relying on them.");
  }
    return { ok: true, file, statements, warnings };
}
