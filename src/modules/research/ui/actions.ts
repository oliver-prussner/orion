"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { aiRunsRepository } from "@/core/db/repositories/ai-runs";
import { researchChecklistRepository } from "@/core/db/repositories/research-checklist";
import { researchRepository, ResearchPublishError } from "@/core/db/repositories/research";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { getDb } from "@/core/db/server";
import { MAX_RESEARCH_FILE_BYTES } from "@/core/research/report-file";
import { researchSessionPrompt } from "@/core/research/template";
import { dateInTimeZone } from "@/core/finance";
import { checkResearchFile, importResearchFile, ResearchImportError } from "../services/import-research";

export type TemplateState = { status: "idle" | "error"; message: string; prompt?: string };

const TemplateInput = z.object({
  exchange: z.enum(["ASX", "NASDAQ", "NYSE"]),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9.\-]{1,10}$/, "Enter the ticker, e.g. WA1."),
  name: z.string().trim().min(1, "Enter the company name.").max(200),
});

/** Builds the text to paste into a Claude session (D-018). Stores nothing. */
export async function templateAction(_prev: TemplateState, form: FormData): Promise<TemplateState> {
  const user = await signedInUser();
  if (!user) return { status: "error", message: "Please sign in again." };
  const parsed = TemplateInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  const checklist = await researchChecklistRepository(getDb(), user.id).current();
  return { status: "idle", message: "", prompt: researchSessionPrompt({ ...parsed.data, asOf: dateInTimeZone(new Date(), "Australia/Sydney") }, checklist) };
}

export type ImportState =
  | { status: "idle"; message: string }
  | { status: "error"; message: string; problems: string[] }
  | { status: "checked"; message: string; warnings: string[] };

async function readFileText(form: FormData): Promise<{ text: string; name: string } | { error: string }> {
  const file = form.get("file");
  const pasted = form.get("text");
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_RESEARCH_FILE_BYTES) return { error: "The file is larger than 1 MB." };
    if (!file.name.toLowerCase().endsWith(".json")) return { error: "Choose the .json research file." };
    return { text: await file.text(), name: file.name };
  }
  if (typeof pasted === "string" && pasted.trim()) return { text: pasted.trim(), name: "pasted text" };
  return { error: "Choose a research file or paste its contents." };
}

/** Checks a research file and, on "import", stores it as a draft and opens it. */
export async function importAction(_prev: ImportState, form: FormData): Promise<ImportState> {
  const user = await signedInUser();
  if (!user) return { status: "error", message: "Please sign in again.", problems: [] };
  const input = await readFileText(form);
  if ("error" in input) return { status: "error", message: input.error, problems: [] };

  let versionId: string;
  try {
    if (form.get("step") !== "import") {
      const { file, warnings } = checkResearchFile(input.text);
      return {
        status: "checked",
        message: `The file is valid: research on ${file.security.name} (${file.security.exchange}: ${file.security.code}) as of ${file.asOf}.`,
        warnings: warnings.map((w) => w.message),
      };
    }
    const db = getDb();
    const result = await importResearchFile(
      { research: researchRepository(db, user.id), securities: securityMasterRepository(db), aiRuns: aiRunsRepository(db, user.id) },
      user.id,
      input.text,
      input.name,
    );
    versionId = result.version.id;
  } catch (error) {
    if (error instanceof ResearchImportError) return { status: "error", message: error.message, problems: [...error.problems] };
    console.error(error);
    return { status: "error", message: "Something went wrong importing that file. Nothing was saved.", problems: [] };
  }
  revalidatePath("/research");
  redirect(`/research/${versionId}`);
}

export type PublishState = { status: "idle" | "error"; message: string };

const PublishInput = z.object({
  versionId: z.uuid(),
  changeSummary: z.string().trim().max(4000).optional(),
  reviewDueOn: z
    .string()
    .trim()
    .regex(/^(\d{4}-\d{2}-\d{2})?$/, "Choose a review date.")
    .optional(),
});

/** Publishes a draft (D-016). After this the version cannot change. */
export async function publishAction(_prev: PublishState, form: FormData): Promise<PublishState> {
  const user = await signedInUser();
  if (!user) return { status: "error", message: "Please sign in again." };
  const parsed = PublishInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  const { versionId, changeSummary, reviewDueOn } = parsed.data;
  try {
    await researchRepository(getDb(), user.id).publish(versionId, { changeSummary, reviewDueOn: reviewDueOn || null });
  } catch (error) {
    if (error instanceof ResearchPublishError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath("/research");
  revalidatePath(`/research/${versionId}`);
  return { status: "idle", message: "" };
}

/** Deletes a draft. Published research cannot be deleted. */
export async function deleteDraftAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const id = z.uuid().safeParse(form.get("versionId"));
  if (!user || !id.success) return;
  await researchRepository(getDb(), user.id).deleteDraft(id.data);
  revalidatePath("/research");
  redirect("/research");
}
