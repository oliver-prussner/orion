"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { getDb } from "@/core/db/server";
import { plainDate } from "@/core/finance";
import { IDEA_STAGES } from "@/core/research/ideas";
import type { JournalState } from "./journal-actions";

const IdeaStepInput = z.object({
  securityId: z.uuid(),
  stage: z.enum(IDEA_STAGES, { message: "Choose the next stage." }),
  reason: z.string().max(2000, "That reason is too long."),
  source: z.string().max(1000, "That source is too long.").optional(),
  occurredOn: z.iso.date({ message: "Choose the date." }),
});

/** Records the next step of an idea (issue #203). */
export async function addIdeaStepAction(_prev: JournalState, form: FormData): Promise<JournalState> {
  const user = await signedInUser();
  if (!user) return { status: "error", message: "Please sign in again." };
  const parsed = IdeaStepInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  const { securityId, occurredOn, ...step } = parsed.data;
  try {
    const saved = await ideasRepository(getDb(), user.id).addStep(securityId, { ...step, occurredOn: plainDate(occurredOn) });
    revalidatePath("/research", "layout");
    return { status: "ok", message: `Recorded: ${saved.stage}.` };
  } catch (error) {
    if (error instanceof Error && error.name === "IdeaStepError") return { status: "error", message: error.message };
    console.error(error);
    return { status: "error", message: "That could not be saved." };
  }
}
