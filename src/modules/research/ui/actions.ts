"use server";

import { LISTING_EXCHANGE_CODES } from "@/core/marketdata/exchanges";
import { fullDate } from "@/lib/ui/dates";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { aiRunsRepository } from "@/core/db/repositories/ai-runs";
import { researchChecklistRepository } from "@/core/db/repositories/research-checklist";
import { researchRepository, ResearchPublishError } from "@/core/db/repositories/research";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { getDb } from "@/core/db/server";
import { PLAYBOOK_IDS } from "@/core/research/playbooks";
import { MAX_RESEARCH_FILE_BYTES } from "@/core/research/report-file";
import { researchRefreshPrompt, researchSessionPrompt } from "@/core/research/template";
import { dateInTimeZone } from "@/core/finance";
import { checkResearchFile, importResearchFile, ResearchImportError } from "@/core/research/import";
import { requireUserDb } from "@/core/auth/require-user-db";

export type TemplateState = { status: "idle" | "error"; message: string; prompt?: string };

const TemplateInput = z.object({
  exchange: z.enum(LISTING_EXCHANGE_CODES),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9.\-]{1,10}$/, "Enter the ticker, e.g. WA1."),
  name: z.string().trim().min(1, "Enter the company name.").max(200),
  playbook: z.enum(PLAYBOOK_IDS, "Choose a company type.").default("general"),
});

/** Builds the text to paste into a Claude session (D-018). Stores nothing. */
export async function templateAction(_prev: TemplateState, form: FormData): Promise<TemplateState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = TemplateInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  const checklist = await researchChecklistRepository(db, user.id).current();
  return { status: "idle", message: "", prompt: researchSessionPrompt({ ...parsed.data, asOf: dateInTimeZone(new Date(), "Australia/Sydney") }, checklist) };
}

const Conclusion = z.object({ conclusion: z.string() });

/** Builds the instructions to refresh a published version (issue #106). Stores nothing. */
export async function refreshAction(_prev: TemplateState, form: FormData): Promise<TemplateState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const id = z.uuid().safeParse(form.get("versionId"));
  if (!id.success) return { status: "error", message: "That research version was not found." };
  const view = await researchRepository(db, user.id).getVersion(id.data);
  if (!view || view.version.status !== "published") return { status: "error", message: "Only accepted research can be refreshed." };
  const exchange = z.enum(LISTING_EXCHANGE_CODES).safeParse(view.security.exchange);
  if (!exchange.success) return { status: "error", message: `Research on ${view.security.exchange} companies cannot be refreshed yet.` };
  const conclusion = Conclusion.safeParse(view.version.assessment);
  const checklist = await researchChecklistRepository(db, user.id).current();
  const prompt = researchRefreshPrompt(
    {
      exchange: exchange.data,
      code: view.security.ticker,
      name: view.security.name,
      asOf: dateInTimeZone(new Date(), "Australia/Sydney"),
      // A refresh follows the same company type as the version it refreshes.
      playbook: PLAYBOOK_IDS.find((id) => id === view.version.playbookId) ?? "general",
    },
    {
      versionNumber: view.version.versionNumber,
      asOf: view.version.asOf,
      summary: view.version.summary,
      conclusion: conclusion.success ? conclusion.data.conclusion : null,
      sections: view.sections.map((s) => ({ title: s.title, body: s.body })),
    },
    checklist,
  );
  return { status: "idle", message: "", prompt };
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
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message, problems: [] };
  const { db, user } = ctx;
  const input = await readFileText(form);
  if ("error" in input) return { status: "error", message: input.error, problems: [] };

  let versionId: string;
  try {
    if (form.get("step") !== "import") {
      const { file, warnings } = checkResearchFile(input.text);
      return {
        status: "checked",
        message: `The file is valid: research on ${file.security.name} (${file.security.exchange}: ${file.security.code}) as of ${fullDate(file.asOf)}.`,
        warnings: warnings.map((w) => w.message),
      };
    }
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
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = PublishInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  const { versionId, changeSummary, reviewDueOn } = parsed.data;
  try {
    await researchRepository(db, user.id).publish(versionId, { changeSummary, reviewDueOn: reviewDueOn || null });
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
