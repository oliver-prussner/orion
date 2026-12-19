"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { getDb } from "@/core/db/server";
import { dateInTimeZone } from "@/core/finance";
import { buildQualityScore, QUALITY_TEMPLATES, QualityScoreError, type Judgement, type ManualMetric } from "../services/quality-score";
import type { JournalState } from "./journal-actions";

const Form = z.object({ securityId: z.uuid(), templateId: z.string().max(100) });
const MAX_FIELD = 1000;

/**
 * Scores a company's quality (D-041) from stored statements and the judgements in
 * the form, and records the run. Blank judgements and figures count as missing.
 */
export async function scoreQualityAction(_prev: JournalState, form: FormData): Promise<JournalState> {
  const user = await signedInUser();
  if (!user) return { status: "error", message: "Please sign in again." };
  const parsed = Form.safeParse({ securityId: form.get("securityId"), templateId: form.get("templateId") });
  if (!parsed.success) return { status: "error", message: "Check the form." };
  const template = QUALITY_TEMPLATES.find((t) => t.id === parsed.data.templateId);
  if (!template) return { status: "error", message: "Choose a score template." };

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

  try {
    const db = getDb();
    const today = dateInTimeZone(new Date(), "Australia/Sydney");
    const statements = await financialStatementsRepository(db).listForSecurity(parsed.data.securityId, { periodLength: "annual" });
    const { result, inputs } = buildQualityScore({ template, statements, judgements, metrics, today });
    await scoreRunsRepository(db, user.id).record({ securityId: parsed.data.securityId, result, inputs, trigger: "user" });
    revalidatePath("/research", "layout");
    revalidatePath("/watchlists", "layout");
    return { status: "ok", message: result.total === null ? "Saved. Not enough evidence for a total yet (grade D)." : `Saved: ${result.total.toFixed(1)} out of 100, grade ${result.grade}.` };
  } catch (error) {
    if (error instanceof QualityScoreError || (error instanceof Error && (error.name === "ScoringError" || error.name === "ScoreRunError"))) return { status: "error", message: error.message };
    console.error(error);
    return { status: "error", message: "That could not be saved." };
  }
}
