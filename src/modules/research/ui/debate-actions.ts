"use server";

import { LISTING_EXCHANGE_CODES } from "@/core/marketdata/exchanges";
import { fullDate } from "@/lib/ui/dates";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { aiRunsRepository } from "@/core/db/repositories/ai-runs";
import { bearCaseDebatesRepository, DebatePublishError } from "@/core/db/repositories/bear-case-debates";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { journalRepository } from "@/core/db/repositories/journal";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { getDb } from "@/core/db/server";
import { dateInTimeZone } from "@/core/finance";
import { debateSessionPrompt } from "@/core/research/debate-template";
import { ResearchImportError } from "@/core/research/import";
import { MAX_RESEARCH_FILE_BYTES } from "@/core/research/report-file";
import { withDebateKillCriterion } from "@/core/theses/adopt";
import { checkDebateFile, importDebateFile } from "../services/import-debate";
import { requireUserDb } from "@/core/auth/require-user-db";

export type DebateTemplateState = { status: "idle" | "error"; message: string; prompt?: string };
export type DebateImportState =
  | { status: "idle"; message: string }
  | { status: "error"; message: string; problems: string[] }
  | { status: "checked"; message: string; warnings: string[] };
export type DebatePublishState = { status: "idle" | "error"; message: string };

const EXCHANGES = z.enum(LISTING_EXCHANGE_CODES);

/** The bear case and its security, for the signed-in user. */
async function loadBearCase(userId: string, id: unknown) {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return null;
  const db = getDb();
  const view = await bearCasesRepository(db, userId).get(parsed.data);
  if (!view) return null;
  const security = (await securityMasterRepository(db).findByIdsWithExchange([view.bearCase.securityId])).get(view.bearCase.securityId);
  return security ? { view, security } : null;
}

/** Builds the debate instructions for a new Claude chat. Stores nothing. */
export async function debateTemplateAction(_prev: DebateTemplateState, form: FormData): Promise<DebateTemplateState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { user } = ctx;
  const loaded = await loadBearCase(user.id, form.get("bearCaseId"));
  if (!loaded) return { status: "error", message: "That case against was not found." };
  const { view, security } = loaded;
  if (view.bearCase.status !== "published") return { status: "error", message: "Accept the case against first." };
  const exchange = EXCHANGES.safeParse(security.exchangeCode);
  if (!exchange.success) return { status: "error", message: `Debates for ${security.exchangeCode} companies are not supported yet.` };
  const b = view.bearCase;
  return {
    status: "idle",
    message: "",
    prompt: debateSessionPrompt({
      exchange: exchange.data,
      code: security.ticker,
      name: security.name,
      asOf: dateInTimeZone(new Date(), "Australia/Sydney"),
      bearCase: {
        versionNumber: b.versionNumber,
        asOf: b.asOf,
        summary: b.summary,
        verdict: b.verdict,
        whyTheMarketMightBeRight: b.whyTheMarketMightBeRight,
        arguments: view.arguments.map((a) => ({ ...a, claims: a.claims.map((c) => ({ ref: c.ref, text: c.text, category: c.category })) })),
      },
    }),
  };
}

async function readFileText(form: FormData): Promise<string | { error: string }> {
  const file = form.get("file");
  const pasted = form.get("text");
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_RESEARCH_FILE_BYTES) return { error: "The file is larger than 1 MB." };
    if (!file.name.toLowerCase().endsWith(".json")) return { error: "Choose the .json debate file." };
    return file.text();
  }
  if (typeof pasted === "string" && pasted.trim()) return pasted.trim();
  return { error: "Choose a debate file or paste its contents." };
}

/** Checks a debate file and, on "import", stores it as a draft and opens it. */
export async function debateImportAction(_prev: DebateImportState, form: FormData): Promise<DebateImportState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message, problems: [] };
  const { db, user } = ctx;
  const loaded = await loadBearCase(user.id, form.get("bearCaseId"));
  if (!loaded) return { status: "error", message: "That case against was not found.", problems: [] };
  const { view, security } = loaded;
  const text = await readFileText(form);
  if (typeof text !== "string") return { status: "error", message: text.error, problems: [] };
  let id: string;
  try {
    if (form.get("step") !== "import") {
      const { file, warnings } = checkDebateFile(text, view, security);
      const n = file.rounds.length;
      return { status: "checked", message: `The file is valid: ${n} round${n === 1 ? "" : "s"} on case against ${file.bearCaseVersion}, as of ${fullDate(file.asOf)}.`, warnings };
    }
    const result = await importDebateFile({ debates: bearCaseDebatesRepository(db, user.id), aiRuns: aiRunsRepository(db, user.id) }, text, view, {
      id: security.id,
      ticker: security.ticker,
      exchangeCode: security.exchangeCode,
    });
    id = result.debate.id;
  } catch (error) {
    if (error instanceof ResearchImportError) return { status: "error", message: error.message, problems: [...error.problems] };
    console.error(error);
    return { status: "error", message: "Something went wrong importing that file. Nothing was saved.", problems: [] };
  }
  revalidatePath("/research", "layout");
  redirect(`/research/debate/${id}`);
}

export async function publishDebateAction(_prev: DebatePublishState, form: FormData): Promise<DebatePublishState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const id = z.uuid().safeParse(form.get("debateId"));
  if (!id.success) return { status: "error", message: "That debate was not found." };
  try {
    await bearCaseDebatesRepository(db, user.id).publish(id.data);
  } catch (error) {
    if (error instanceof DebatePublishError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath("/research", "layout");
  return { status: "idle", message: "Accepted." };
}

export async function deleteDebateDraftAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const id = z.uuid().safeParse(form.get("debateId"));
  if (!user || !id.success) return;
  const deleted = await bearCaseDebatesRepository(getDb(), user.id).deleteDraft(id.data);
  revalidatePath("/research", "layout");
  if (deleted) redirect(`/research/bear-case/${deleted.bearCaseId}#debates`);
}

export type AdoptKillCriterionState = { status: "idle" | "ok" | "error"; message: string };

/**
 * Adds an open debate point to the current thesis as a new pillar with the
 * judge's suggested kill criterion, saved as a new thesis version (issue #235).
 */
export async function adoptKillCriterionAction(_prev: AdoptKillCriterionState, form: FormData): Promise<AdoptKillCriterionState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const id = z.uuid().safeParse(form.get("debateId"));
  const round = z.coerce.number().int().min(0).safeParse(form.get("round"));
  if (!id.success || !round.success) return { status: "error", message: "That debate point was not found." };
  const view = await bearCaseDebatesRepository(db, user.id).get(id.data);
  const point = view?.rounds[round.data];
  if (!view || !point) return { status: "error", message: "That debate point was not found." };
  if (view.debate.status !== "published") return { status: "error", message: "Accept the debate first." };
  if (point.outcome === "answered" || !point.suggestedKillCriterion) return { status: "error", message: "This point has nothing left open to add." };
  const journal = journalRepository(db, user.id);
  const thesis = (await journal.currentTheses([view.debate.securityId])).get(view.debate.securityId);
  if (!thesis) return { status: "error", message: "Write your reasons for owning this company first, then add this." };
  const bearCase = await bearCasesRepository(db, user.id).get(view.debate.bearCaseId);
  const result = withDebateKillCriterion(thesis.pillars, { argumentTitle: bearCase?.arguments[point.argument - 1]?.title ?? `Argument ${point.argument}`, killCriterion: point.suggestedKillCriterion });
  if (!result.ok) return { status: "error", message: result.reason };
  const saved = await journal.addThesis({
    securityId: thesis.securityId,
    statement: thesis.statement,
    wouldChangeMyMind: thesis.wouldChangeMyMind,
    researchVersionId: thesis.researchVersionId,
    sellConditions: thesis.sellConditions,
    pillars: result.pillars,
  });
  revalidatePath("/research", "layout");
  return { status: "ok", message: `Added to your reasons for owning it (version ${saved.versionNumber}).` };
}
