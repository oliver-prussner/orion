"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { CashFlowReportError, cashFlowReportsRepository } from "@/core/db/repositories/cash-flows";
import { getDb } from "@/core/db/server";
import { CashFlowFormError, parseCashFlowForm } from "../services/cash-flows";
import { requireUserDb } from "@/core/auth/require-user-db";

export type CashFlowState = { status: "idle" | "ok" | "error"; message: string };

/** Saves one quarter's Appendix 4C or 5B figures (issue #198). */
export async function addCashFlowReportAction(_prev: CashFlowState, form: FormData): Promise<CashFlowState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  try {
    const input = parseCashFlowForm(form);
    await cashFlowReportsRepository(db, user.id).add(input);
  } catch (error) {
    if (error instanceof CashFlowFormError || error instanceof CashFlowReportError) return { status: "error", message: error.message };
    console.error(error);
    return { status: "error", message: "That could not be saved." };
  }
  revalidatePath("/research", "layout");
  return { status: "ok", message: "Quarter saved." };
}

export async function deleteCashFlowReportAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const id = z.uuid().safeParse(form.get("id"));
  if (!user || !id.success) return;
  await cashFlowReportsRepository(getDb(), user.id).delete(id.data);
  revalidatePath("/research", "layout");
}
