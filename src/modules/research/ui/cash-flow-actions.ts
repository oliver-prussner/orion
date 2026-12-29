"use server";

import { fullDate } from "@/lib/ui/dates";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { CashFlowReportError, cashFlowReportsRepository } from "@/core/db/repositories/cash-flows";
import { getDb } from "@/core/db/server";
import { CASH_FLOW_REPORT_MAX_BYTES, CashFlowReportReadError, readCashFlowReportPdf, type CashFlowReportDraft } from "@/core/sources/cash-flow-report";
import { PdfTextError } from "@/core/sources/pdf-text";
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

export type CashFlowReadState = { status: "idle" | "ok" | "error"; message: string; draft?: CashFlowReportDraft; readAt?: number };

/**
 * Reads a lodged Appendix 4C or 5B PDF and returns its figures to prefill the
 * entry form (issue #250). Saves nothing: the person checks and saves.
 */
export async function readCashFlowPdfAction(_prev: CashFlowReadState, form: FormData): Promise<CashFlowReadState> {
  const user = await signedInUser();
  if (!user) return { status: "error", message: "Please sign in again." };
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { status: "error", message: "Choose the report's PDF first." };
  if (file.size > CASH_FLOW_REPORT_MAX_BYTES) return { status: "error", message: "That file is over 5 MB. Use the PDF as lodged with the ASX." };
  try {
    const draft = await readCashFlowReportPdf(new Uint8Array(await file.arrayBuffer()));
    const estimate = draft.reportedQuarters ? ` The company estimates ${draft.reportedQuarters} quarters of funding.` : "";
    return { status: "ok", message: `Figures read from Appendix ${draft.form} for the quarter ended ${fullDate(draft.quarterEnded)}. Check them against the report, add the link, then save.${estimate}`, draft, readAt: Date.now() };
  } catch (error) {
    if (error instanceof CashFlowReportReadError || error instanceof PdfTextError) return { status: "error", message: error.message };
    console.error(error);
    return { status: "error", message: "That PDF could not be read. Enter the figures by hand." };
  }
}
