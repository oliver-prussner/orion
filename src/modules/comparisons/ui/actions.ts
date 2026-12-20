"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ComparisonSetInputError, comparisonsRepository, MAX_COMPARISON_MEMBERS } from "@/core/db/repositories/comparisons";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { parseCompanyCodes } from "../services/company-codes";
import { requireUserDb } from "@/core/auth/require-user-db";

export interface FormState {
  status: "idle" | "ok" | "error";
  message: string;
  /** What was typed, so the form can show it again after an error (React resets forms after an action). */
  values?: { name: string; companies: string; purpose: string };
}

const SetInput = z.object({
  name: z.string().trim().min(1, "Give the comparison a name.").max(80, "Use at most 80 characters."),
  purpose: z.string().trim().max(500, "Use at most 500 characters.").optional(),
  companies: z.string().max(400, "Too many companies."),
});

export async function createComparisonAction(_prev: FormState, form: FormData): Promise<FormState> {
  const values = { name: String(form.get("name") ?? ""), companies: String(form.get("companies") ?? ""), purpose: String(form.get("purpose") ?? "") };
  const fail = (message: string): FormState => ({ status: "error", message, values });
  const ctx = await requireUserDb();
  if (!ctx.ok) return fail(ctx.message);
  const { db, user } = ctx;
  const parsed = SetInput.safeParse({ name: form.get("name"), purpose: form.get("purpose") || undefined, companies: form.get("companies") ?? "" });
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Check the form.");

  // Companies ticked from holdings and watchlists, plus any typed codes.
  const picks = [...new Set(form.getAll("pick").map(String))].filter((p) => z.uuid().safeParse(p).success);
  const codes = parseCompanyCodes(parsed.data.companies, MAX_COMPARISON_MEMBERS, picks.length > 0 ? 0 : 2);
  if (!codes.ok) return fail(codes.message);

  const master = securityMasterRepository(db);
  const picked = await master.findByIds(picks);
  const securityIds: string[] = picks.filter((id) => picked.has(id));
  const unknown: string[] = [];
  for (const c of codes.codes) {
    const found = (await master.findActive(c.exchange, [c.ticker])).get(c.ticker);
    if (found && !securityIds.includes(found.id)) securityIds.push(found.id);
    else unknown.push(`${c.exchange}:${c.ticker}`);
  }
  if (unknown.length > 0) {
    return fail(`Orion does not know ${unknown.join(", ")} yet. Companies appear once they are imported, watched or researched.`);
  }
  if (securityIds.length < 2) return fail("Pick or enter at least two companies.");
  if (securityIds.length > MAX_COMPARISON_MEMBERS) return fail(`Compare at most ${MAX_COMPARISON_MEMBERS} companies at a time.`);

  let id: string;
  try {
    id = (await comparisonsRepository(db, user.id).createSet({ name: parsed.data.name, purpose: parsed.data.purpose ?? null, securityIds })).id;
  } catch (error) {
    if (error instanceof ComparisonSetInputError) return fail(error.message);
    if (String((error as { cause?: unknown }).cause ?? error).includes("comparison_sets_user_name_uq")) {
      return fail("You already have a comparison with that name.");
    }
    throw error;
  }
  revalidatePath("/comparisons");
  redirect(`/comparisons/${id}`);
}

export async function deleteComparisonAction(form: FormData): Promise<void> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return;
  const { db, user } = ctx;
  const id = z.uuid().safeParse(form.get("id"));
  if (!id.success) return;
  await comparisonsRepository(db, user.id).deleteSet(id.data);
  revalidatePath("/comparisons");
  redirect("/comparisons");
}
