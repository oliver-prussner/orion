"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { CatalystError, catalystsRepository } from "@/core/db/repositories/catalysts";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { getDb } from "@/core/db/server";
import { CatalystFormError, parseCatalystForm } from "../services/catalyst-form";
import type { FormState } from "./actions";
import { requireUserDb } from "@/core/auth/require-user-db";

const PATH = "/automations";
const Id = z.uuid();

export async function addCatalystAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  try {
    const { code, ...event } = parseCatalystForm(form);
    const security = (await securityMasterRepository(db).findActive("ASX", [code])).get(code);
    if (!security) return { status: "error", message: `Orion does not know the ASX code ${code} yet. Add it to a watchlist or import a trade first.` };
    await catalystsRepository(db, user.id).add({ ...event, securityId: security.id });
  } catch (error) {
    if (error instanceof CatalystFormError || error instanceof CatalystError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath(PATH);
  return { status: "ok", message: "Date added to the calendar." };
}

export async function deleteCatalystAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const id = Id.safeParse(form.get("id"));
  if (!user || !id.success) return;
  await catalystsRepository(getDb(), user.id).delete(id.data);
  revalidatePath(PATH);
}
