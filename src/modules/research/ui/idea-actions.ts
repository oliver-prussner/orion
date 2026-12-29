"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { dateInTimeZone, plainDate } from "@/core/finance";
import { IDEA_CARD_FIELDS, IdeaCardAnswersSchema, type IdeaCardAnswers } from "@/core/research/idea-card";
import { IDEA_CHOICES, IDEA_STAGES, type IdeaChoice } from "@/core/research/ideas";
import type { JournalState } from "./journal-actions";
import { requireUserDb } from "@/core/auth/require-user-db";

const IdeaStepInput = z.object({
  securityId: z.uuid(),
  stage: z.enum(IDEA_STAGES, { message: "Choose the next stage." }),
  reason: z.string().max(2000, "That reason is too long."),
  source: z.string().max(1000, "That source is too long.").optional(),
  occurredOn: z.iso.date({ message: "Choose the date." }),
});

/** Records the next step of an idea (issue #203). */
export async function addIdeaStepAction(_prev: JournalState, form: FormData): Promise<JournalState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = IdeaStepInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  const { securityId, occurredOn, ...step } = parsed.data;
  try {
    const saved = await ideasRepository(db, user.id).addStep(securityId, { ...step, occurredOn: plainDate(occurredOn) });
    revalidatePath("/research", "layout");
    return { status: "ok", message: `Recorded: ${saved.stage}.` };
  } catch (error) {
    if (error instanceof Error && error.name === "IdeaStepError") return { status: "error", message: error.message };
    console.error(error);
    return { status: "error", message: "That could not be saved." };
  }
}

const IdeaChoiceInput = z.object({ securityId: z.uuid(), choice: z.enum(Object.keys(IDEA_CHOICES) as [IdeaChoice, ...IdeaChoice[]]) });

/** "Research next" or "Not for me" on a company Orion found: one press, recorded as a pipeline step. */
export async function chooseIdeaAction(_prev: JournalState, form: FormData): Promise<JournalState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const parsed = IdeaChoiceInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: "That could not be saved." };
  try {
    await ideasRepository(ctx.db, ctx.user.id).addStep(parsed.data.securityId, { ...IDEA_CHOICES[parsed.data.choice], occurredOn: dateInTimeZone(new Date(), "Australia/Sydney") });
    revalidatePath("/research", "layout");
    revalidatePath("/");
    return { status: "ok", message: "Saved." };
  } catch (error) {
    if (error instanceof Error && error.name === "IdeaStepError") return { status: "error", message: error.message };
    console.error(error);
    return { status: "error", message: "That could not be saved." };
  }
}

/**
 * Saves a new version of the opportunity card (intelligence design Phase 1):
 * for each of the ten questions, the answer and its evidence category, or
 * nothing for unknown. An answer without a category is refused.
 */
export async function saveIdeaCardAction(_prev: JournalState, form: FormData): Promise<JournalState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const securityId = z.uuid().safeParse(form.get("securityId"));
  if (!securityId.success) return { status: "error", message: "That security was not found." };
  const answers: Record<string, unknown> = {};
  for (const field of IDEA_CARD_FIELDS) {
    const text = String(form.get(`${field.key}.text`) ?? "").trim();
    const category = String(form.get(`${field.key}.category`) ?? "");
    if (!text) {
      answers[field.key] = { status: "unknown" };
      continue;
    }
    if (!category) return { status: "error", message: `${field.label}: choose the evidence category, or clear the answer to mark it unknown.` };
    answers[field.key] = { status: "answered", text, category };
  }
  const parsed = IdeaCardAnswersSchema.safeParse(answers);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const label = IDEA_CARD_FIELDS.find((f) => f.key === issue?.path[0])?.label;
    return { status: "error", message: `${label ? `${label}: ` : ""}${issue?.message ?? "Check the card."}` };
  }
  const first = String(form.get("firstAvailableOn") ?? "").trim();
  const firstOn = first ? z.iso.date().safeParse(first) : null;
  if (firstOn && !firstOn.success) return { status: "error", message: "Choose a valid date for when it first became available." };
  try {
    const card = await ideasRepository(db, user.id).saveCard(securityId.data, {
      answers: parsed.data as IdeaCardAnswers,
      source: "ollie",
      firstAvailableOn: firstOn?.success ? plainDate(firstOn.data) : null,
    });
    revalidatePath("/research", "layout");
    return { status: "ok", message: `Saved card version ${card.versionNumber}.` };
  } catch (error) {
    console.error(error);
    return { status: "error", message: "That could not be saved." };
  }
}
