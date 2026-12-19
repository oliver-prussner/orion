"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { CashFlowReportError, cashFlowReportsRepository } from "@/core/db/repositories/cash-flows";
import { getDb } from "@/core/db/server";
import { CashFlowFormError, parseCashFlowForm } from "../services/cash-flows";

export type CashFlowState = { status: "idle" | "ok" | "error"; message: string };

/** Saves one quarter's Appendix 4C or 5B figures (issue #198). */
export async function addCashFlowReportAction(_prev: CashFlowState, form: FormData): Promise<CashFlowState> {
  const user = await signedInUser();
  if (!user) return { status: "error", message: "Please sign in again." };
  try {
    const input = parseCashFlowForm(form);
    await cashFlowReportsRepository(getDb(), user.id).add(input);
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
