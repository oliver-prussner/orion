"use server";

import { revalidatePath } from "next/cache";
import { usersRepository } from "@/core/db/repositories/users";
import { PreferencesInput, savedMessage } from "../services/preferences";
import { requireUserDb } from "@/core/auth/require-user-db";

export interface FormState {
  status: "idle" | "ok" | "error";
  message: string;
  /** What was typed, so a refused form can be shown again without retyping. */
  values?: Record<string, string>;
}

export async function savePreferencesAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const values = Object.fromEntries(["displayName", "reportingCurrency", "timeZone"].map((k) => [k, String(form.get(k) ?? "")]));
  const parsed = PreferencesInput.safeParse(values);
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form.", values };
  const { changed } = await usersRepository(db, user.id).updatePreferences(parsed.data);
  revalidatePath("/settings");
  return { status: "ok", message: savedMessage(changed), values };
}
