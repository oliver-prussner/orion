"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { companyStatementsRepository } from "@/core/db/repositories/company-statements";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { getDb } from "@/core/db/server";
import { dateInTimeZone } from "@/core/finance";
import type { FinancialStatement } from "@/core/marketdata/types";
import { checkStatementsFile, importStatementsFile, MAX_STATEMENTS_FILE_BYTES, statementsSessionPrompt, StatementsImportError } from "@/core/statements";

export type StatementsTemplateState = { status: "idle" | "error"; message: string; prompt?: string };

const TemplateInput = z.object({
  exchange: z.enum(["ASX", "NASDAQ", "NYSE"]),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9.\-]{1,10}$/, "Enter the ticker, e.g. WA1."),
  name: z.string().trim().min(1, "Enter the company name.").max(200),
});

/** Builds the instructions for copying a company's statements in a Claude chat. Stores nothing. */
export async function statementsTemplateAction(_prev: StatementsTemplateState, form: FormData): Promise<StatementsTemplateState> {
  const user = await signedInUser();
  if (!user) return { status: "error", message: "Please sign in again." };
  const parsed = TemplateInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  return { status: "idle", message: "", prompt: statementsSessionPrompt({ ...parsed.data, asOf: dateInTimeZone(new Date(), "Australia/Sydney") }) };
}

/** One row of the preview: key figures of a period, in the file's units. */
export interface PreviewRow {
  period: string;
  periodEnd: string;
  revenue: string;
  netIncome: string;
  totalAssets: string;
  equity: string;
  operatingCashFlow: string;
}

export type StatementsImportState =
  | { status: "idle"; message: string }
  | { status: "error"; message: string; problems: string[] }
  | { status: "checked"; message: string; warnings: string[]; preview: PreviewRow[]; unitNote: string }
  | { status: "imported"; message: string; warnings: string[]; securityId: string };

async function readFileText(form: FormData): Promise<{ text: string; name: string } | { error: string }> {
  const file = form.get("file");
  const pasted = form.get("text");
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_STATEMENTS_FILE_BYTES) return { error: `The file is larger than ${MAX_STATEMENTS_FILE_BYTES / 1024} KB.` };
    if (!file.name.toLowerCase().endsWith(".json")) return { error: "Choose the .json statements file." };
    return { text: await file.text(), name: file.name };
  }
  if (typeof pasted === "string" && pasted.trim()) return { text: pasted.trim(), name: "pasted text" };
  return { error: "Choose a statements file or paste its contents." };
}

function preview(statements: readonly FinancialStatement[]): PreviewRow[] {
  const rows = new Map<string, PreviewRow>();
  for (const s of statements) {
    const row = rows.get(s.periodEnd) ?? { period: s.fiscalPeriod, periodEnd: s.periodEnd, revenue: "", netIncome: "", totalAssets: "", equity: "", operatingCashFlow: "" };
    const value = (code: string) => s.lineItems.find((l) => l.code === code)?.value.toString() ?? "";
    if (s.type === "income") Object.assign(row, { revenue: value("revenue"), netIncome: value("net_income") });
    if (s.type === "balance_sheet") Object.assign(row, { totalAssets: value("total_assets"), equity: value("shareholders_equity") });
    if (s.type === "cash_flow") Object.assign(row, { operatingCashFlow: value("operating_cash_flow") });
    rows.set(s.periodEnd, row);
  }
  return [...rows.values()].sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
}

/** Checks a statements file (with a preview) and, on "import", stores the statements. */
export async function statementsImportAction(_prev: StatementsImportState, form: FormData): Promise<StatementsImportState> {
  const user = await signedInUser();
  if (!user) return { status: "error", message: "Please sign in again.", problems: [] };
  const input = await readFileText(form);
  if ("error" in input) return { status: "error", message: input.error, problems: [] };

  try {
    if (form.get("step") !== "import") {
      const { file, statements, warnings } = checkStatementsFile(input.text);
      return {
        status: "checked",
        message: `The file is valid: ${statements.length} statements for ${file.company.name} (${file.company.exchange}: ${file.company.code}) from "${file.source.title}".`,
        warnings,
        preview: preview(statements),
        unitNote: `${file.currency}, in ${file.unit}`,
      };
    }
    const db = getDb();
    const result = await importStatementsFile(
      { securities: securityMasterRepository(db), companyStatements: companyStatementsRepository(db, user.id) },
      user.id,
      input.text,
      input.name,
    );
    revalidatePath(`/research/security/${result.securityId}`);
    const { company } = result.file;
    return {
      status: "imported",
      message: `Imported ${result.statementsWritten} statements for ${company.name} (${company.exchange}: ${company.code}). Ratios, valuations and comparisons now use them.`,
      warnings: result.warnings,
      securityId: result.securityId,
    };
  } catch (error) {
    if (error instanceof StatementsImportError) return { status: "error", message: error.message, problems: [...error.problems] };
    console.error(error);
    return { status: "error", message: "Something went wrong importing that file. Nothing was saved.", problems: [] };
  }
}
