"use server";

import { LISTING_EXCHANGE_CODES } from "@/core/marketdata/exchanges";
import { fullDate } from "@/lib/ui/dates";
import { companyHref } from "@/lib/company-links";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { aiRunsRepository } from "@/core/db/repositories/ai-runs";
import { BearCasePublishError, bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { getDb } from "@/core/db/server";
import { dateInTimeZone } from "@/core/finance";
import { bearCaseSessionPrompt } from "@/core/research/bear-case-template";
import { MAX_RESEARCH_FILE_BYTES } from "@/core/research/report-file";
import { checkBearCaseFile, importBearCaseFile } from "@/core/research/import-bear-case";
import { ResearchImportError } from "@/core/research/import";
import { requireUserDb } from "@/core/auth/require-user-db";

export type BearCaseTemplateState = { status: "idle" | "error"; message: string; prompt?: string };
export type BearCaseImportState =
  | { status: "idle"; message: string }
  | { status: "error"; message: string; problems: string[] }
  | { status: "checked"; message: string; warnings: string[] };

const EXCHANGES = z.enum(LISTING_EXCHANGE_CODES);

async function securityFor(id: unknown) {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return null;
  return (await securityMasterRepository(getDb()).findByIdsWithExchange([parsed.data])).get(parsed.data) ?? null;
}

/** Builds the bear case instructions for a new Claude chat. Stores nothing. */
export async function bearCaseTemplateAction(_prev: BearCaseTemplateState, form: FormData): Promise<BearCaseTemplateState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const security = await securityFor(form.get("securityId"));
  if (!security) return { status: "error", message: "That company was not found." };
  const exchange = EXCHANGES.safeParse(security.exchangeCode);
  if (!exchange.success) return { status: "error", message: `Bear cases for ${security.exchangeCode} companies are not supported yet.` };
  return {
    status: "idle",
    message: "",
    prompt: bearCaseSessionPrompt({ exchange: exchange.data, code: security.ticker, name: security.name, asOf: dateInTimeZone(new Date(), "Australia/Sydney") }),
  };
}

async function readFileText(form: FormData): Promise<string | { error: string }> {
  const file = form.get("file");
  const pasted = form.get("text");
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_RESEARCH_FILE_BYTES) return { error: "The file is larger than 1 MB." };
    if (!file.name.toLowerCase().endsWith(".json")) return { error: "Choose the .json bear case file." };
    return file.text();
  }
  if (typeof pasted === "string" && pasted.trim()) return pasted.trim();
  return { error: "Choose a bear case file or paste its contents." };
}

/** Checks a bear case file and, on "import", stores it as a draft and opens it. */
export async function bearCaseImportAction(_prev: BearCaseImportState, form: FormData): Promise<BearCaseImportState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message, problems: [] };
  const { db, user } = ctx;
  const security = await securityFor(form.get("securityId"));
  if (!security) return { status: "error", message: "That company was not found.", problems: [] };
  const text = await readFileText(form);
  if (typeof text !== "string") return { status: "error", message: text.error, problems: [] };
  let id: string;
  try {
    if (form.get("step") !== "import") {
      const { file, warnings } = checkBearCaseFile(text);
      return { status: "checked", message: `The file is valid: a bear case on ${file.security.name} as of ${fullDate(file.asOf)}, ${file.arguments.length} argument${file.arguments.length === 1 ? "" : "s"}.`, warnings };
    }
    const result = await importBearCaseFile({ bearCases: bearCasesRepository(db, user.id), securities: securityMasterRepository(db), aiRuns: aiRunsRepository(db, user.id) }, user.id, text, {
      id: security.id,
      ticker: security.ticker,
      exchangeCode: security.exchangeCode,
    });
    id = result.bearCase.id;
  } catch (error) {
    if (error instanceof ResearchImportError) return { status: "error", message: error.message, problems: [...error.problems] };
    console.error(error);
    return { status: "error", message: "Something went wrong importing that file. Nothing was saved.", problems: [] };
  }
  revalidatePath("/research", "layout");
  redirect(`/research/bear-case/${id}`);
}

export type BearCasePublishState = { status: "idle" | "error"; message: string };

export async function publishBearCaseAction(_prev: BearCasePublishState, form: FormData): Promise<BearCasePublishState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const id = z.uuid().safeParse(form.get("bearCaseId"));
  if (!id.success) return { status: "error", message: "That bear case was not found." };
  try {
    await bearCasesRepository(db, user.id).publish(id.data);
  } catch (error) {
    if (error instanceof BearCasePublishError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath("/research", "layout");
  return { status: "idle", message: "Accepted." };
}

export async function deleteBearCaseDraftAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const id = z.uuid().safeParse(form.get("bearCaseId"));
  const securityId = z.uuid().safeParse(form.get("securityId"));
  if (!user || !id.success) return;
  await bearCasesRepository(getDb(), user.id).deleteDraft(id.data);
  revalidatePath("/research", "layout");
  if (securityId.success) redirect(companyHref(securityId.data, "bear-case"));
}
