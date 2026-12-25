"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { companyStatementsRepository } from "@/core/db/repositories/company-statements";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { getDb } from "@/core/db/server";
import { dateInTimeZone } from "@/core/finance";
import { statementDraftsRepository } from "@/core/db/repositories/statement-drafts";
import { checkStatementsFile, importStatementsFile, MAX_STATEMENTS_FILE_BYTES, statementsSessionPrompt, StatementsImportError } from "@/core/statements";

import { preview, type PreviewRow } from "../services/statements-preview";
import { requireUserDb } from "@/core/auth/require-user-db";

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
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const parsed = TemplateInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  return { status: "idle", message: "", prompt: statementsSessionPrompt({ ...parsed.data, asOf: dateInTimeZone(new Date(), "Australia/Sydney") }) };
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

/** Checks a statements file (with a preview) and, on "import", stores the statements. */
export async function statementsImportAction(_prev: StatementsImportState, form: FormData): Promise<StatementsImportState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message, problems: [] };
  const { db, user } = ctx;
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

const DraftId = z.uuid();

type Drafts = ReturnType<typeof statementDraftsRepository>;

/** Imports one pending draft; false (draft left pending, page shows why) when it no longer passes the checks. */
async function importDraft(db: ReturnType<typeof getDb>, userId: string, drafts: Drafts, id: string): Promise<boolean> {
  const draft = await drafts.get(id);
  if (!draft || draft.status !== "pending") return false;
  try {
    const result = await importStatementsFile(
      { securities: securityMasterRepository(db), companyStatements: companyStatementsRepository(db, userId) },
      userId,
      draft.body,
      `Orion connector draft ${draft.id}`,
    );
    await drafts.markImported(draft.id);
    revalidatePath(`/research/security/${result.securityId}`);
    return true;
  } catch (error) {
    if (!(error instanceof StatementsImportError)) throw error;
    return false;
  }
}

/**
 * Back to the top of the drafts, where the page says what was imported. The
 * buttons sit below a list that empties, so on a phone the message would
 * otherwise be off the screen. `done` only makes the address new each time.
 */
function showImported(): never {
  revalidatePath("/research/statements");
  redirect(`/research/statements?done=${Date.now()}#drafts`);
}

/** Imports a statements draft saved through the connector (T14, D-035), after ollie compared it with the report. */
export async function importStatementsDraftAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const id = DraftId.safeParse(form.get("id"));
  if (!user || !id.success) return;
  const db = getDb();
  if (await importDraft(db, user.id, statementDraftsRepository(db, user.id), id.data)) showImported();
  revalidatePath("/research/statements");
}

/**
 * Imports every draft listed on the page when ollie pressed "Import all", oldest
 * first, so a later report's figures replace an earlier one's. Only the ids the
 * page showed are imported; a draft saved since then waits for the next look.
 */
export async function importAllStatementsDraftsAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const ids = z.array(DraftId).max(100).safeParse(form.getAll("id"));
  if (!user || !ids.success) return;
  const db = getDb();
  const drafts = statementDraftsRepository(db, user.id);
  const shown = new Set(ids.data);
  const oldestFirst = (await drafts.pending()).filter((d) => shown.has(d.id)).reverse();
  let imported = 0;
  for (const draft of oldestFirst) if (await importDraft(db, user.id, drafts, draft.id)) imported += 1;
  if (imported > 0) showImported();
  revalidatePath("/research/statements");
}

export async function discardStatementsDraftAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const id = DraftId.safeParse(form.get("id"));
  if (!user || !id.success) return;
  await statementDraftsRepository(getDb(), user.id).discard(id.data);
  revalidatePath("/research/statements");
}
