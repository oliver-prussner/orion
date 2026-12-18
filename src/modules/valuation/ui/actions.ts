"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { ComparablesVersionError, comparablesVersionsRepository } from "@/core/db/repositories/comparables-versions";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { OutcomeInputError, outcomesRepository } from "@/core/db/repositories/outcomes";
import { PeerSetInputError, peerSetsRepository } from "@/core/db/repositories/peer-sets";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { valuationsRepository, ValuationVersionError } from "@/core/db/repositories/valuations";
import { getDb } from "@/core/db/server";
import { isCurrencyCode, plainDate, toDecimal, ValuationError } from "@/core/finance";
import { OUTCOME_METRICS, outcomesFromStatements } from "@/core/valuation/outcomes";
import { formToInputs, ValuationFormError, type FormValues } from "../services/form-inputs";
import { loadComparablesInputs } from "../services/load-comparables";
import { parsePeerLines, PeerLinesError } from "../services/peer-lines";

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

/**
 * Saves a company's peers from the peers box (one "CODE reason" per line).
 * Errors come back in the URL so the plain form needs no browser script.
 */
export async function savePeersAction(form: FormData): Promise<void> {
  const securityId = String(form.get("securityId") ?? "");
  if (!z.uuid().safeParse(securityId).success) redirect("/valuation");
  const back = (error?: string) => `/valuation?security=${securityId}${error ? `&peersError=${encodeURIComponent(error)}` : ""}#peers`;
  const user = await signedInUser();
  if (!user) redirect(back("Please sign in again."));
  const db = getDb();
  const securitiesRepo = securityMasterRepository(db);
  const subject = (await securitiesRepo.findByIdsWithExchange([securityId])).get(securityId);
  if (!subject) redirect("/valuation");

  let error: string | undefined;
  try {
    const lines = parsePeerLines(String(form.get("peers") ?? "").slice(0, 10_000), subject.exchangeCode);
    const ids = new Map<string, string>();
    for (const exchange of new Set(lines.map((l) => l.exchange))) {
      const found = await securitiesRepo.findActive(exchange, lines.filter((l) => l.exchange === exchange).map((l) => l.code));
      for (const [ticker, row] of found) ids.set(`${exchange}:${ticker}`, row.id);
    }
    const missing = lines.map((l) => `${l.exchange}:${l.code}`).filter((key) => !ids.has(key));
    if (missing.length > 0) {
      throw new PeerSetInputError(`${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not in Orion yet. Add ${missing.length === 1 ? "it" : "them"} from a watchlist first.`);
    }
    const peers = lines.map((l) => ({ securityId: ids.get(`${l.exchange}:${l.code}`)!, reason: l.reason }));
    await peerSetsRepository(db, user.id).savePeers(securityId, { peers, notes: String(form.get("notes") ?? "") });
  } catch (e) {
    if (e instanceof PeerLinesError || e instanceof PeerSetInputError) error = e.message;
    else throw e;
  }
  revalidatePath("/valuation");
  redirect(back(error));
}

/** Re-builds the comparables snapshot on the server and saves it as an immutable version. */
export async function saveComparablesAction(form: FormData): Promise<void> {
  const securityId = String(form.get("securityId") ?? "");
  if (!z.uuid().safeParse(securityId).success) redirect("/valuation");
  const back = (error?: string) => `/valuation?security=${securityId}${error ? `&comparablesError=${encodeURIComponent(error)}` : ""}#comparables`;
  const user = await signedInUser();
  if (!user) redirect(back("Please sign in again."));
  const asOf = z.iso.date().safeParse(form.get("asOf"));
  if (!asOf.success) redirect(back("Choose the date the valuation reflects."));
  const db = getDb();
  let error: string | undefined;
  try {
    const loaded = await loadComparablesInputs(db, user.id, securityId);
    if ("noPeers" in loaded) throw new ComparablesVersionError("Choose peers first.");
    if ("error" in loaded) throw new ComparablesVersionError(loaded.error);
    await comparablesVersionsRepository(db, user.id).saveVersion({
      securityId,
      asOf: plainDate(asOf.data),
      inputs: loaded.inputs,
      notes: String(form.get("notes") ?? "").slice(0, 5000),
      changeSummary: String(form.get("changeSummary") ?? "").slice(0, 500),
    });
  } catch (e) {
    if (e instanceof ComparablesVersionError || e instanceof ValuationError) error = e.message;
    else throw e;
  }
  revalidatePath("/valuation");
  redirect(back(error));
}

const resultsBack = (securityId: string, notice?: string) => `/valuation?security=${securityId}${notice ? `&resultsNotice=${encodeURIComponent(notice)}` : ""}#results`;

/** Records reported results from the stored annual statements (only new or changed values). */
export async function recordOutcomesFromStatementsAction(form: FormData): Promise<void> {
  const securityId = String(form.get("securityId") ?? "");
  if (!z.uuid().safeParse(securityId).success) redirect("/valuation");
  const user = await signedInUser();
  if (!user) redirect(resultsBack(securityId, "Please sign in again."));
  const db = getDb();
  const statements = await financialStatementsRepository(db).listForSecurity(securityId, { periodLength: "annual" });
  let notice: string;
  if (statements.length === 0) notice = "No annual statements are stored for this company yet; enter results by hand instead.";
  else {
    const saved = await outcomesRepository(db, user.id).recordFromStatements(securityId, outcomesFromStatements(statements));
    notice = saved.length === 0 ? "Results are already up to date with the stored statements." : `Recorded ${saved.length} new or changed result${saved.length === 1 ? "" : "s"}.`;
  }
  revalidatePath("/valuation");
  redirect(resultsBack(securityId, notice));
}

/** Records one result typed by ollie, with its source. */
export async function recordManualOutcomeAction(form: FormData): Promise<void> {
  const securityId = String(form.get("securityId") ?? "");
  if (!z.uuid().safeParse(securityId).success) redirect("/valuation");
  const user = await signedInUser();
  if (!user) redirect(resultsBack(securityId, "Please sign in again."));
  const parsed = z
    .object({
      fiscalPeriod: z.string().trim().min(1, "Give the year label, e.g. FY2026.").max(20),
      periodEnd: z.iso.date({ message: "Choose the year end date." }),
      metric: z.enum(OUTCOME_METRICS),
      valueMillions: z.string().trim().regex(/^[+-]?(\d+(\.\d*)?|\.\d+)$/, "Type the amount as a number, e.g. 1234.5."),
      resultCurrency: z.string().refine(isCurrencyCode, "Unknown currency."),
      sourceDetail: z.string().trim().min(1, "Say where the figure comes from.").max(300),
    })
    .safeParse(Object.fromEntries(form.entries()));
  let notice = "Result recorded.";
  if (!parsed.success) notice = parsed.error.issues[0]?.message ?? "Check the form.";
  else {
    try {
      await outcomesRepository(getDb(), user.id).recordManual(securityId, {
        fiscalPeriod: parsed.data.fiscalPeriod,
        periodEnd: plainDate(parsed.data.periodEnd),
        metric: parsed.data.metric,
        value: toDecimal(parsed.data.valueMillions).times(1_000_000),
        currency: parsed.data.resultCurrency,
        sourceDetail: parsed.data.sourceDetail,
      });
    } catch (e) {
      if (e instanceof OutcomeInputError) notice = e.message;
      else throw e;
    }
  }
  revalidatePath("/valuation");
  redirect(resultsBack(securityId, notice));
}
