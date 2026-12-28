"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUserDb } from "@/core/auth/require-user-db";
import { newsChecksRepository } from "@/core/db/repositories/news-checks";

export type NewsCheckState = { status: "idle" | "ok" | "error"; message: string };

const DecisionInput = z.object({ checkId: z.uuid(), decision: z.enum(["agreed", "dismissed"]) });

/** Agrees that news changes nothing, which takes the company off the re-research list, or dismisses Claude's note. */
export async function decideNewsCheckAction(_prev: NewsCheckState, form: FormData): Promise<NewsCheckState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const parsed = DecisionInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: "Reload the page and try again." };
  if (!(await newsChecksRepository(ctx.db, ctx.user.id).decide(parsed.data.checkId, parsed.data.decision))) return { status: "error", message: "That note was already decided." };
  revalidatePath("/research", "layout");
  revalidatePath("/digest");
  revalidatePath("/");
  return { status: "ok", message: "Done." };
}
