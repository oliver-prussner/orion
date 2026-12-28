"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUserDb } from "@/core/auth/require-user-db";
import { thesisDraftsRepository } from "@/core/db/repositories/thesis-drafts";

export type ThesisDraftState = { status: "idle" | "ok" | "error"; message: string };

function refresh() {
  revalidatePath("/research", "layout");
  revalidatePath("/watchlists", "layout");
  revalidatePath("/");
}

const DecisionInput = z.object({ draftId: z.uuid(), decision: z.enum(["save", "discard"]) });

/** Saves one proposed thesis as ollie's own, or discards it (company page). */
export async function decideThesisDraftAction(_prev: ThesisDraftState, form: FormData): Promise<ThesisDraftState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const parsed = DecisionInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: "Reload the page and try again." };
  const repo = thesisDraftsRepository(ctx.db, ctx.user.id);
  if (parsed.data.decision === "discard") {
    if (!(await repo.discard(parsed.data.draftId))) return { status: "error", message: "That proposal was already decided." };
  } else {
    const result = await repo.save(parsed.data.draftId);
    if (result.status === "decided") return { status: "error", message: "That proposal was already decided." };
    if (result.status === "newer_thesis") return { status: "error", message: "You wrote a thesis after this was proposed, so it was not replaced. Discard this one, or copy what you want into a new version." };
  }
  refresh();
  return { status: "ok", message: parsed.data.decision === "save" ? "Saved as your thesis." : "Proposal discarded." };
}

/** Saves every proposed thesis the page showed. One that ollie has since overtaken stays waiting. */
export async function saveAllThesisDraftsAction(form: FormData): Promise<void> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return;
  const ids = z.array(z.uuid()).max(100).safeParse(form.getAll("draftId"));
  if (!ids.success) return;
  const repo = thesisDraftsRepository(ctx.db, ctx.user.id);
  for (const id of ids.data) await repo.save(id);
  refresh();
  // To the list of saved theses: the button sat below text that is now gone, so on a phone the result would be off the screen.
  redirect(`/research?done=${Date.now()}#saved-theses`);
}
