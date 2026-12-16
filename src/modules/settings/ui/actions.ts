"use server";

import { revalidatePath } from "next/cache";
import { signedInUser } from "@/core/auth/server";
import { usersRepository } from "@/core/db/repositories/users";
import { getDb } from "@/core/db/server";
import { PreferencesInput, savedMessage } from "../services/preferences";

export interface FormState {
  status: "idle" | "ok" | "error";
  message: string;
  /** What was typed, so a refused form can be shown again without retyping. */
  values?: Record<string, string>;
}

export async function savePreferencesAction(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await signedInUser();
  if (!user) return { status: "error", message: "Please sign in again." };
  const values = Object.fromEntries(["displayName", "reportingCurrency", "timeZone"].map((k) => [k, String(form.get(k) ?? "")]));
  const parsed = PreferencesInput.safeParse(values);
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form.", values };
  const { changed } = await usersRepository(getDb(), user.id).updatePreferences(parsed.data);
  revalidatePath("/settings");
  return { status: "ok", message: savedMessage(changed), values };
}
