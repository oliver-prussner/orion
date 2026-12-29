"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUserDb } from "@/core/auth/require-user-db";
import { acceptCase } from "../services/accept-case";

export type AcceptCaseState = { status: "idle" | "ok" | "error"; message: string };

const draftId = z.uuid().nullish().transform((v) => v ?? null);
const AcceptInput = z.object({ securityId: z.uuid(), statements: z.array(z.uuid()).max(20), research: draftId, valuation: draftId, bearCase: draftId, qualityScore: draftId, opportunityScore: draftId });

/** Accepts the copied accounts, research, valuation, bear case and scores the page showed for one new company (D-071). */
export async function acceptCaseAction(_prev: AcceptCaseState, form: FormData): Promise<AcceptCaseState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const parsed = AcceptInput.safeParse({ ...Object.fromEntries(form), statements: form.getAll("statements") });
  if (!parsed.success) return { status: "error", message: "Reload the page and try again." };
  const { securityId, ...ids } = parsed.data;
  const { problem } = await acceptCase(ctx.db, ctx.user.id, securityId, ids, new Date());
  revalidatePath("/research", "layout");
  revalidatePath("/watchlists", "layout");
  revalidatePath("/valuation", "layout");
  revalidatePath("/");
  return problem ? { status: "error", message: problem } : { status: "ok", message: "Saved as yours." };
}
