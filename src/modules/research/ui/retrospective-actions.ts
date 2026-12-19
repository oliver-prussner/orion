"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { outcomesRepository } from "@/core/db/repositories/outcomes";
import { retrospectivesRepository } from "@/core/db/repositories/retrospectives";
import { getDb } from "@/core/db/server";
import { currency, OUTCOME_METRICS, plainDate, toDecimal } from "@/core/finance";
import type { JournalState } from "./journal-actions";
import { requireUserDb } from "@/core/auth/require-user-db";

const optionalId = z
  .string()
  .optional()
  .transform((v) => (v ? v : null))
  .pipe(z.uuid().nullable());
const optionalText = z.string().trim().max(4000, "That text is too long.").optional();

const StatementsInput = z.object({ securityId: z.uuid(), provider: z.string().min(1) });

const OutcomeInput = z.object({
  securityId: z.uuid(),
  fiscalPeriod: z.string().trim().min(1, "Give the financial year, e.g. FY2027.").max(20),
  periodEnd: z.iso.date({ message: "Choose the period end date." }),
  metric: z.enum(OUTCOME_METRICS),
  // Typed in millions, e.g. 104.5.
  valueMillions: z.string().trim().regex(/^-?\d+(\.\d+)?$/, "Give the figure in millions, e.g. 104.5."),
  currency: z.string().trim().toUpperCase().length(3, "Give a three-letter currency, e.g. AUD."),
  description: z.string().trim().min(1, "Say where the figure comes from.").max(500),
  url: z.union([z.literal(""), z.url({ protocol: /^https$/, message: "The link must start with https://." })]).optional(),
  correctionReason: optionalText,
});

const RetrospectiveInput = z.object({
  securityId: z.uuid(),
  decisionId: optionalId,
  valuationVersionId: optionalId,
  writtenOn: z.iso.date({ message: "Choose the date." }),
  wentRight: optionalText,
  wentWrong: optionalText,
  failedAssumptions: optionalText,
  lessons: z.string().trim().min(1, "Write the lessons.").max(4000, "The lessons are too long."),
});

async function run<T>(schema: z.ZodType<T>, form: FormData, save: (userId: string, input: T) => Promise<string>): Promise<JournalState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { user } = ctx;
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  let message: string;
  try {
    message = await save(user.id, parsed.data);
  } catch (error) {
    console.error(error);
    const known = error instanceof Error && ["OutcomeError", "RetrospectiveError", "UnknownCurrencyError"].includes(error.name);
    return { status: "error", message: known ? (error as Error).message : "That could not be saved." };
  }
  revalidatePath("/research", "layout");
  return { status: "ok", message };
}

export async function recordOutcomesFromStatementsAction(_prev: JournalState, form: FormData): Promise<JournalState> {
  return run(StatementsInput, form, async (userId, input) => {
    const written = await outcomesRepository(getDb(), userId).recordFromStatements(input.securityId, input.provider);
    return written.length === 0 ? "Nothing new: the recorded results already match the stored statements." : `Recorded ${written.length} result${written.length === 1 ? "" : "s"} from the stored statements.`;
  });
}

export async function recordOutcomeAction(_prev: JournalState, form: FormData): Promise<JournalState> {
  return run(OutcomeInput, form, async (userId, input) => {
    await outcomesRepository(getDb(), userId).recordManual({
      securityId: input.securityId,
      fiscalPeriod: input.fiscalPeriod,
      periodEnd: plainDate(input.periodEnd),
      metric: input.metric,
      value: toDecimal(input.valueMillions).times(1_000_000),
      currency: currency(input.currency),
      description: input.description,
      url: input.url || null,
      correctionReason: input.correctionReason || null,
    });
    return input.correctionReason ? "Correction recorded; the earlier figure is kept." : "Result recorded.";
  });
}

export async function writeRetrospectiveAction(_prev: JournalState, form: FormData): Promise<JournalState> {
  return run(RetrospectiveInput, form, async (userId, input) => {
    await retrospectivesRepository(getDb(), userId).write({ ...input, writtenOn: plainDate(input.writtenOn) });
    return "Retrospective saved.";
  });
}
