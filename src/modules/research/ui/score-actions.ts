"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { scoreDraftsRepository } from "@/core/db/repositories/score-drafts";
import { dateInTimeZone, OPPORTUNITY_V1, type ScoreTemplate } from "@/core/finance";
import { buildOpportunityScore, loadOpportunityFacts } from "../services/opportunity-score";
import { buildQualityScore, QUALITY_TEMPLATES, QualityScoreError, type Judgement, type ManualMetric } from "../services/quality-score";

import type { JournalState } from "./journal-actions";
import { requireUserDb } from "@/core/auth/require-user-db";

const Form = z.object({ securityId: z.uuid(), templateId: z.string().max(100) });
const MAX_FIELD = 1000;

/**
 * Scores a company's quality (D-041) from stored statements and the judgements in
 * the form, and records the run. Blank judgements and figures count as missing.
 */
export async function scoreQualityAction(_prev: JournalState, form: FormData): Promise<JournalState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = Form.safeParse({ securityId: form.get("securityId"), templateId: form.get("templateId") });
  if (!parsed.success) return { status: "error", message: "Check the form." };
  const template = QUALITY_TEMPLATES.find((t) => t.id === parsed.data.templateId);
  if (!template) return { status: "error", message: "Choose a score template." };

  const { judgements, metrics } = formEntries(form, template);

  try {
    const today = dateInTimeZone(new Date(), "Australia/Sydney");
    const statements = await financialStatementsRepository(db).listForSecurity(parsed.data.securityId, { periodLength: "annual" });
    const { result, inputs } = buildQualityScore({ template, statements, judgements, metrics, today });
    const run = await scoreRunsRepository(db, user.id).record({ securityId: parsed.data.securityId, result, inputs, trigger: "user" });
    await markDraftUsed(db, user.id, form, run.id);
    revalidatePath("/research", "layout");
    revalidatePath("/watchlists", "layout");
    return { status: "ok", message: result.total === null ? "Saved. Not enough evidence for a total yet (grade D)." : `Saved: ${result.total.toFixed(1)} out of 100, grade ${result.grade}.` };
  } catch (error) {
    if (error instanceof QualityScoreError || (error instanceof Error && (error.name === "ScoringError" || error.name === "ScoreRunError"))) return { status: "error", message: error.message };
    console.error(error);
    return { status: "error", message: "That could not be saved." };
  }
}

/** When the form was opened from a connector draft, links the draft to the score ollie saved. */
async function markDraftUsed(db: Parameters<typeof scoreDraftsRepository>[0], userId: string, form: FormData, runId: string): Promise<void> {
  const draftId = z.uuid().safeParse(form.get("draftId"));
  if (draftId.success) await scoreDraftsRepository(db, userId).markUsed(draftId.data, runId);
}

/** Discards a connector score draft; nothing else changes. */
export async function discardScoreDraftAction(form: FormData): Promise<void> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return;
  const draftId = z.uuid().safeParse(form.get("draftId"));
  if (!draftId.success) return;
  await scoreDraftsRepository(ctx.db, ctx.user.id).discard(draftId.data);
  revalidatePath("/research", "layout");
}

/**
 * Saves every score draft the Research page listed when ollie pressed "Save all"
 * as their own score, exactly as proposed: quality first, then opportunity
 * (whose verdict reads the latest quality score). Each is computed the way the
 * score form computes it, with Orion's own measured factors. A draft that no
 * longer fits stays waiting; only the ids the page showed are saved.
 */
export async function saveAllScoreDraftsAction(form: FormData): Promise<void> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return;
  const { db, user } = ctx;
  const ids = z.array(z.uuid()).max(100).safeParse(form.getAll("draftId"));
  if (!ids.success) return;
  const shown = new Set(ids.data);
  const drafts = scoreDraftsRepository(db, user.id);
  const waiting = (await drafts.pending()).filter((d) => shown.has(d.id));
  const ordered = [...waiting.filter((d) => d.kind === "quality"), ...waiting.filter((d) => d.kind === "opportunity")];
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const runs = scoreRunsRepository(db, user.id);
  for (const draft of ordered) {
    const judgements: Record<string, Judgement> = { ...draft.judgements };
    const metrics: Record<string, ManualMetric> = { ...draft.metrics };
    try {
      if (draft.kind === "quality") {
        const template = QUALITY_TEMPLATES.find((t) => t.id === draft.templateId);
        if (!template) continue;
        const statements = await financialStatementsRepository(db).listForSecurity(draft.securityId, { periodLength: "annual" });
        const { result, inputs } = buildQualityScore({ template, statements, judgements, metrics, today });
        const run = await runs.record({ securityId: draft.securityId, result, inputs, trigger: "user" });
        await drafts.markUsed(draft.id, run.id);
      } else {
        const { facts, gates } = await loadOpportunityFacts(db, user.id, draft.securityId, today);
        const { result, inputs, verdict } = buildOpportunityScore({ facts, judgements, metrics, gates, today });
        const run = await runs.record({ securityId: draft.securityId, result, inputs, verdict, trigger: "user" });
        await drafts.markUsed(draft.id, run.id);
      }
    } catch (error) {
      if (error instanceof QualityScoreError || (error instanceof Error && (error.name === "ScoringError" || error.name === "ScoreRunError"))) continue;
      throw error;
    }
  }
  revalidatePath("/research", "layout");
  revalidatePath("/watchlists", "layout");
  revalidatePath("/");
  // To the list of saved scores: the button sat below a list that is now gone, so on a phone the result would be off the screen.
  redirect(`/research?done=${Date.now()}#saved-scores`);
}

/** Judgements and hand-entered figures from a score form; blank ones count as missing. */
function formEntries(form: FormData, template: ScoreTemplate): { judgements: Record<string, Judgement>; metrics: Record<string, ManualMetric> } {
  const text = (name: string) => {
    const v = form.get(name);
    return typeof v === "string" ? v.slice(0, MAX_FIELD) : "";
  };
  const judgements: Record<string, Judgement> = {};
  const metrics: Record<string, ManualMetric> = {};
  for (const pillar of template.pillars) {
    for (const f of pillar.subFactors) {
      if (f.kind === "rubric") {
        const score = text(`score.${f.key}`);
        if (score !== "") judgements[f.key] = { score: Number(score), reason: text(`reason.${f.key}`) };
      } else {
        const value = text(`value.${f.key}`).trim();
        if (value !== "") metrics[f.key] = { value, source: text(`source.${f.key}`), category: Number(text(`category.${f.key}`) || "2") };
      }
    }
  }
  return { judgements, metrics };
}

const VERDICT_WORDS = {
  buy_candidate: "buy candidate",
  wait_for_price: "good company, wait for a better price",
  special_situation: "special situation",
  not_now: "not now",
  insufficient_evidence: "not enough evidence",
} as const;

/**
 * Scores whether buying now is likely to reward the risk (D-041): Orion works out
 * the measured factors from the valuation, prices and its forecast track record;
 * the form gives the judgements. The hard rules run and the verdict is stored.
 */
export async function scoreOpportunityAction(_prev: JournalState, form: FormData): Promise<JournalState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const securityId = z.uuid().safeParse(form.get("securityId"));
  if (!securityId.success) return { status: "error", message: "Check the form." };
  const { judgements, metrics } = formEntries(form, OPPORTUNITY_V1);
  try {
    const today = dateInTimeZone(new Date(), "Australia/Sydney");
    const { facts, gates } = await loadOpportunityFacts(db, user.id, securityId.data, today);
    const { result, inputs, verdict } = buildOpportunityScore({ facts, judgements, metrics, gates, today });
    const run = await scoreRunsRepository(db, user.id).record({ securityId: securityId.data, result, inputs, verdict, trigger: "user" });
    await markDraftUsed(db, user.id, form, run.id);
    revalidatePath("/research", "layout");
    revalidatePath("/watchlists", "layout");
    revalidatePath("/");
    return {
      status: "ok",
      message: verdict.score === null ? "Saved. Not enough evidence for a score yet." : `Saved: ${verdict.score.toFixed(1)} out of 100, grade ${result.grade}, ${VERDICT_WORDS[verdict.action]}.`,
    };
  } catch (error) {
    if (error instanceof QualityScoreError || (error instanceof Error && (error.name === "ScoringError" || error.name === "ScoreRunError"))) return { status: "error", message: error.message };
    console.error(error);
    return { status: "error", message: "That could not be saved." };
  }
}
