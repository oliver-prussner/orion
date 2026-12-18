"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { valuationsRepository, ValuationVersionError } from "@/core/db/repositories/valuations";
import { getDb } from "@/core/db/server";
import { plainDate, ValuationError } from "@/core/finance";
import { formToInputs, ValuationFormError, type FormValues } from "../services/form-inputs";

export interface ValuationFormState {
  status: "idle" | "error";
  message: string;
  values?: FormValues;
}

const MAX_SNAPSHOT_CHARS = 20_000;

/** Values the form's inputs and saves them as a new immutable version. */
export async function saveValuationAction(_prev: ValuationFormState, form: FormData): Promise<ValuationFormState> {
  const user = await signedInUser();
  if (!user) return { status: "error", message: "Please sign in again." };
  const values: FormValues = {};
  for (const [key, value] of form.entries()) if (typeof value === "string") values[key] = value;

  const meta = z
    .object({
      securityId: z.uuid(),
      asOf: z.iso.date({ message: "Choose the date the valuation reflects." }),
      notes: z.string().max(5000, "Keep notes under 5,000 characters.").optional(),
      changeSummary: z.string().max(500, "Keep the change summary under 500 characters.").optional(),
      dataSnapshot: z.string().max(MAX_SNAPSHOT_CHARS).optional(),
    })
    .safeParse({ securityId: values.securityId, asOf: values.asOf, notes: values.notes, changeSummary: values.changeSummary, dataSnapshot: values.dataSnapshot });
  if (!meta.success) return { status: "error", message: meta.error.issues[0]?.message ?? "Check the form.", values };

  let dataSnapshot: Record<string, unknown> = {};
  try {
    const parsed: unknown = meta.data.dataSnapshot ? JSON.parse(meta.data.dataSnapshot) : {};
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) dataSnapshot = parsed as Record<string, unknown>;
  } catch {
    // A damaged snapshot field only loses provenance detail; record that instead of failing.
    dataSnapshot = { note: "Data snapshot from the form could not be read." };
  }

  let id: string;
  try {
    const inputs = formToInputs(values);
    const version = await valuationsRepository(getDb(), user.id).saveVersion({
      securityId: meta.data.securityId,
      asOf: plainDate(meta.data.asOf),
      inputs,
      dataSnapshot: { ...dataSnapshot, enteredBy: "ollie", method: "dcf" },
      notes: meta.data.notes,
      changeSummary: meta.data.changeSummary,
    });
    id = version.id;
  } catch (error) {
    if (error instanceof ValuationFormError || error instanceof ValuationError || error instanceof ValuationVersionError) {
      return { status: "error", message: error.message, values };
    }
    throw error;
  }
  revalidatePath("/valuation");
  redirect(`/valuation?version=${id}`);
}
