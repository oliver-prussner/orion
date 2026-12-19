"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { researchChecklistRepository } from "@/core/db/repositories/research-checklist";
import type { JournalState } from "./journal-actions";
import { requireUserDb } from "@/core/auth/require-user-db";

const ChecklistInput = z.object({
  items: z.string().max(30_000, "The checklist is too long."),
  changeSummary: z.string().trim().min(1, "Say what changed and why.").max(2000, "The reason is too long."),
  retrospectiveId: z
    .string()
    .optional()
    .transform((v) => (v ? v : null))
    .pipe(z.uuid().nullable()),
});

/** Saves the edited checklist (one item per line) as a new version (issue #99). */
export async function saveChecklistAction(_prev: JournalState, form: FormData): Promise<JournalState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = ChecklistInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  try {
    const v = await researchChecklistRepository(db, user.id).saveVersion({ ...parsed.data, items: parsed.data.items.split("\n") });
    revalidatePath("/research", "layout");
    return { status: "ok", message: `Checklist version ${v.versionNumber} saved. New research instructions include it.` };
  } catch (error) {
    if (error instanceof Error && error.name === "ChecklistError") return { status: "error", message: error.message };
    console.error(error);
    return { status: "error", message: "That could not be saved." };
  }
}
