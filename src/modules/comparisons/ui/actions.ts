"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { ComparisonSetInputError, comparisonsRepository, MAX_COMPARISON_MEMBERS } from "@/core/db/repositories/comparisons";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { getDb } from "@/core/db/server";
import { parseCompanyCodes } from "../services/company-codes";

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
  const user = await signedInUser();
  if (!user) return fail("Please sign in again.");
  const parsed = SetInput.safeParse({ name: form.get("name"), purpose: form.get("purpose") || undefined, companies: form.get("companies") ?? "" });
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Check the form.");

  const codes = parseCompanyCodes(parsed.data.companies, MAX_COMPARISON_MEMBERS);
  if (!codes.ok) return fail(codes.message);

  const db = getDb();
  const master = securityMasterRepository(db);
  const securityIds: string[] = [];
  const unknown: string[] = [];
  for (const c of codes.codes) {
    const found = (await master.findActive(c.exchange, [c.ticker])).get(c.ticker);
    if (found) securityIds.push(found.id);
    else unknown.push(`${c.exchange}:${c.ticker}`);
  }
  if (unknown.length > 0) {
    return fail(`Orion does not know ${unknown.join(", ")} yet. Companies appear once they are imported, watched or researched.`);
  }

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
  const user = await signedInUser();
  if (!user) return;
  const id = z.uuid().safeParse(form.get("id"));
  if (!id.success) return;
  await comparisonsRepository(getDb(), user.id).deleteSet(id.data);
  revalidatePath("/comparisons");
  redirect("/comparisons");
}
