"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { journalRepository } from "@/core/db/repositories/journal";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { ThesisCheckError, thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { getDb } from "@/core/db/server";
import { dateInTimeZone, plainDate } from "@/core/finance";
import { buyDecisionProblems } from "@/core/research/buy-checks";
import { hasSeriousRedFlags } from "@/core/research/opportunity-facts";
import { pillarsFromForm } from "../services/thesis-form";
import { requireUserDb } from "@/core/auth/require-user-db";

const MIN_OVERRIDE_REASON = 10;

export type JournalState = { status: "idle" | "ok" | "error"; message: string };

const optionalId = z
  .string()
  .optional()
  .transform((v) => (v ? v : null))
  .pipe(z.uuid().nullable());
const text = (label: string, max: number) => z.string().trim().min(1, `${label} is required.`).max(max, `${label} is too long.`);

const ThesisInput = z.object({
  securityId: z.uuid(),
  statement: text("Your reasons", 4000),
  wouldChangeMyMind: text("What would change your mind", 4000),
  researchVersionId: optionalId,
  sellConditions: z
    .string()
    .trim()
    .max(4000, "Sell conditions are too long.")
    .optional()
    .transform((v) => (v ? v : null)),
  conviction: z
    .string()
    .optional()
    .transform((v) => (v ? Number(v) : null))
    .pipe(z.number().int().min(1).max(5, "Conviction is from 1 to 5.").nullable()),
});

const NoteInput = z.object({ securityId: z.uuid(), body: text("The note", 4000), researchVersionId: optionalId });

const DecisionInput = z.object({
  securityId: z.uuid(),
  action: z.enum(["buy", "sell", "hold", "watch", "pass"]),
  decidedOn: z.iso.date({ message: "Choose the date of the decision." }),
  reasons: text("Reasons", 4000),
  researchVersionId: optionalId,
  thesisId: optionalId,
  changedByOrion: z
    .string()
    .trim()
    .max(1000, "What Orion showed you is too long.")
    .optional()
    .transform((v) => (v ? v : null)),
  gateOverrideReason: z
    .string()
    .trim()
    .max(1000, "The reason for overriding the buy checks is too long.")
    .optional()
    .transform((v) => (v ? v : null)),
});

async function run<T>(schema: z.ZodType<T>, form: FormData, save: (userId: string, input: T) => Promise<unknown>, done: string): Promise<JournalState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { user } = ctx;
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  try {
    await save(user.id, parsed.data);
  } catch (error) {
    console.error(error);
    return { status: "error", message: "That could not be saved. Reasons and decisions can only rely on research about this company that you have accepted." };
  }
  revalidatePath("/research", "layout");
  return { status: "ok", message: done };
}

export async function addThesisAction(_prev: JournalState, form: FormData): Promise<JournalState> {
  const fields = new Map([...form.entries()].map(([k, v]) => [k, String(v)]));
  const structure = pillarsFromForm(fields);
  if ("error" in structure) return { status: "error", message: structure.error };
  return run(ThesisInput, form, (userId, input) => journalRepository(getDb(), userId).addThesis({ ...input, pillars: structure.pillars }), "Your reasons are saved.");
}

const ManualCheckInput = z.object({
  thesisId: z.uuid(),
  indicatorKey: z.string().uuid(),
  status: z.enum(["pass", "fail"], { message: "Choose whether it holds." }),
  note: z
    .string()
    .trim()
    .max(2000, "The note is too long.")
    .optional()
    .transform((v) => (v ? v : null)),
});

/** Records ollie's check of a manual thesis indicator (issue #191). */
export async function recordManualCheckAction(_prev: JournalState, form: FormData): Promise<JournalState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = ManualCheckInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  try {
    await thesisChecksRepository(db, user.id).record([{ ...parsed.data, source: "manual" }], "user");
  } catch (error) {
    if (error instanceof ThesisCheckError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath("/research", "layout");
  return { status: "ok", message: "Check recorded." };
}

export async function addNoteAction(_prev: JournalState, form: FormData): Promise<JournalState> {
  return run(NoteInput, form, (userId, input) => journalRepository(getDb(), userId).addNote(input), "Note added.");
}

export async function recordDecisionAction(_prev: JournalState, form: FormData): Promise<JournalState> {
  const action = form.get("action");
  const securityId = z.uuid().safeParse(form.get("securityId"));
  const override = String(form.get("gateOverrideReason") ?? "").trim();
  let overridden = false;
  if (action === "buy" && securityId.success) {
    const ctx = await requireUserDb();
    if (!ctx.ok) return { status: "error", message: ctx.message };
    const { db, user } = ctx;
    const [[latest], bearCase, policy, scores] = await Promise.all([
      valuationsRepository(db, user.id).listVersions(securityId.data),
      bearCasesRepository(db, user.id).latestPublished(securityId.data),
      investmentPolicyRepository(db, user.id).current(),
      scoreRunsRepository(db, user.id).latestBySecurity([securityId.data]),
    ]);
    const problems = buyDecisionProblems({
      today: dateInTimeZone(new Date(), "Australia/Sydney"),
      latestValuation: latest ? { versionNumber: latest.versionNumber, hasProbabilities: latest.inputs.weights !== undefined, riskTier: latest.inputs.riskTier ?? null } : null,
      latestBearCase: bearCase ? { versionNumber: bearCase.versionNumber, asOf: plainDate(bearCase.asOf) } : null,
      bearCaseMaxAgeDays: policy?.bearCaseMaxAgeDays ?? undefined,
      seriousRedFlags: hasSeriousRedFlags(scores.get(securityId.data)?.quality ?? null),
    });
    if (problems.length > 0) {
      // An override needs a real reason (issue #252); it is stored on the decision and audited with it.
      if (override.length < MIN_OVERRIDE_REASON) {
        return {
          status: "error",
          message: `Not recorded. ${problems.join(" ")} If these checks do not fit this buy, say why in "Buy anyway" (at least ${MIN_OVERRIDE_REASON} characters).`,
        };
      }
      overridden = true;
    }
  }
  // A reason is kept only when it actually overrode failed checks, so the scorecard counts real overrides.
  if (!overridden) form.set("gateOverrideReason", "");
  return run(DecisionInput, form, (userId, input) => journalRepository(getDb(), userId).recordDecision(input), overridden ? "Decision recorded with the buy checks overridden." : "Decision recorded.");
}

export async function deleteNoteAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const id = z.uuid().safeParse(form.get("noteId"));
  if (!user || !id.success) return;
  await journalRepository(getDb(), user.id).deleteNote(id.data);
  revalidatePath("/research", "layout");
}
