"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { credibilityRepository, PromiseError } from "@/core/db/repositories/credibility";
import { getDb } from "@/core/db/server";
import { plainDate } from "@/core/finance";
import { requireUserDb } from "@/core/auth/require-user-db";

export type PromiseState = { status: "idle" | "ok" | "error"; message: string };

const IsoDate = z.iso.date({ message: "Enter dates as dates." });
const text = (max: number, message: string) => z.string({ message }).trim().min(1, message).max(max, `Use at most ${max} characters.`);
const optionalUrl = z
  .string()
  .trim()
  .max(1000)
  .optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || v.startsWith("https://"), "Links must start with https://.");

const AddForm = z.object({
  securityId: z.uuid(),
  kind: z.enum(["guidance", "milestone"], { message: "Choose guidance or a milestone." }),
  statement: text(500, "Write what management promised."),
  madeOn: IsoDate,
  dueBy: IsoDate,
  sourceDescription: text(500, "Say where it was said."),
  sourceUrl: optionalUrl,
});

const ResolveForm = z.object({
  id: z.uuid(),
  outcome: z.enum(["delivered", "partly", "missed"], { message: "Choose what happened." }),
  resolvedOn: IsoDate,
  resolutionSource: text(500, "Say where the outcome is shown."),
  resolutionNote: z.string().trim().max(1000).optional(),
});

const field = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v : undefined;
};

/** Records a promise management made (issue #254). */
export async function addPromiseAction(_prev: PromiseState, form: FormData): Promise<PromiseState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = AddForm.safeParse(Object.fromEntries(["securityId", "kind", "statement", "madeOn", "dueBy", "sourceDescription", "sourceUrl"].map((k) => [k, field(form, k)])));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  const d = parsed.data;
  try {
    await credibilityRepository(db, user.id).add({ ...d, madeOn: plainDate(d.madeOn), dueBy: plainDate(d.dueBy) });
  } catch (error) {
    if (error instanceof PromiseError) return { status: "error", message: error.message };
    console.error(error);
    return { status: "error", message: "That could not be saved." };
  }
  revalidatePath("/research", "layout");
  return { status: "ok", message: "Promise recorded." };
}

/** Records what happened to a promise; it cannot be changed afterwards. */
export async function resolvePromiseAction(_prev: PromiseState, form: FormData): Promise<PromiseState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = ResolveForm.safeParse(Object.fromEntries(["id", "outcome", "resolvedOn", "resolutionSource", "resolutionNote"].map((k) => [k, field(form, k)])));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  const d = parsed.data;
  try {
    const done = await credibilityRepository(db, user.id).resolve(d.id, { ...d, resolvedOn: plainDate(d.resolvedOn) });
    if (!done) return { status: "error", message: "That promise is already resolved." };
  } catch (error) {
    if (error instanceof PromiseError) return { status: "error", message: error.message };
    console.error(error);
    return { status: "error", message: "That could not be saved." };
  }
  revalidatePath("/research", "layout");
  return { status: "ok", message: "Outcome recorded." };
}

/** Takes back an outcome Claude recorded, so the promise is open again (D-192). */
export async function undoOutcomeAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const id = z.uuid().safeParse(form.get("id"));
  if (!user || !id.success) return;
  await credibilityRepository(getDb(), user.id).undoClaudeOutcome(id.data);
  revalidatePath("/research", "layout");
}

/** Deletes an unresolved promise entered by mistake. */
export async function deletePromiseAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const id = z.uuid().safeParse(form.get("id"));
  if (!user || !id.success) return;
  await credibilityRepository(getDb(), user.id).deletePending(id.data);
  revalidatePath("/research", "layout");
}
