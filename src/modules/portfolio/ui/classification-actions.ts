"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUserDb } from "@/core/auth/require-user-db";
import { ClassificationTreeError, weightedClassificationsRepository } from "@/core/db/repositories/weighted-classifications";
import { toDecimal } from "@/core/finance";

export interface ClassificationFormState {
  status: "idle" | "ok" | "error";
  message: string;
}

const done = (message: string): ClassificationFormState => {
  revalidatePath("/portfolio/classifications");
  revalidatePath("/portfolio/allocation");
  return { status: "ok", message };
};

/** "60" (percent, as typed) to "0.6"; blank stays blank. */
const percentToFraction = (raw: FormDataEntryValue | null): string => {
  const text = typeof raw === "string" ? raw.trim().replace(/%$/, "") : "";
  if (text === "") return "";
  if (!/^\d+(\.\d+)?$/.test(text)) throw new ClassificationTreeError(`"${text}" is not a percentage.`);
  return toDecimal(text).div(100).toString();
};

async function run(work: (repo: ReturnType<typeof weightedClassificationsRepository>) => Promise<string>): Promise<ClassificationFormState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  try {
    return done(await work(weightedClassificationsRepository(ctx.db, ctx.user.id)));
  } catch (error) {
    if (error instanceof ClassificationTreeError) return { status: "error", message: error.message };
    throw error;
  }
}

const Create = z.object({ name: z.string(), categories: z.string() });

/** A new classification, categories separated by commas (issue #240). */
export async function createClassificationAction(_prev: ClassificationFormState, form: FormData): Promise<ClassificationFormState> {
  const parsed = Create.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: "Give a name and the categories." };
  return run(async (repo) => {
    await repo.create(parsed.data.name, parsed.data.categories.split(","));
    return "Classification added.";
  });
}

/** Category targets as percentages, from fields named `target:<categoryId>`. */
export async function setTargetsAction(_prev: ClassificationFormState, form: FormData): Promise<ClassificationFormState> {
  const treeId = z.uuid().safeParse(form.get("treeId"));
  if (!treeId.success) return { status: "error", message: "Unknown classification." };
  return run(async (repo) => {
    const targets = new Map<string, string | null>();
    for (const [key, value] of form) if (key.startsWith("target:")) targets.set(key.slice(7), percentToFraction(value) || null);
    await repo.setTargets(treeId.data, targets);
    return "Targets saved.";
  });
}

/** One holding's split as percentages, from fields named `weight:<categoryId>`. */
export async function setSplitAction(_prev: ClassificationFormState, form: FormData): Promise<ClassificationFormState> {
  const ids = z.object({ treeId: z.uuid(), securityId: z.uuid() }).safeParse({ treeId: form.get("treeId"), securityId: form.get("securityId") });
  if (!ids.success) return { status: "error", message: "Unknown classification or holding." };
  return run(async (repo) => {
    const weights = new Map<string, string>();
    for (const [key, value] of form) if (key.startsWith("weight:")) weights.set(key.slice(7), percentToFraction(value));
    await repo.setSplit(ids.data.treeId, ids.data.securityId, weights);
    return "Split saved.";
  });
}

export async function removeClassificationAction(_prev: ClassificationFormState, form: FormData): Promise<ClassificationFormState> {
  const treeId = z.uuid().safeParse(form.get("treeId"));
  if (!treeId.success) return { status: "error", message: "Unknown classification." };
  return run(async (repo) => {
    await repo.remove(treeId.data);
    return "Classification removed.";
  });
}
