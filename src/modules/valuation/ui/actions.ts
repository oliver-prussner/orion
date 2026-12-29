"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ComparablesVersionError, comparablesVersionsRepository } from "@/core/db/repositories/comparables-versions";
import { PeerSetInputError, peerSetsRepository } from "@/core/db/repositories/peer-sets";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { predictionsRepository } from "@/core/db/repositories/predictions";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import { valuationsRepository, ValuationVersionError } from "@/core/db/repositories/valuations";
import { dateInTimeZone, plainDate, ValuationError } from "@/core/finance";
import { futureDateProblem } from "@/core/valuation/future-dates";
import { formToExplorerInputs } from "../services/explorer-form";
import { formToInputs, ValuationFormError, type FormValues } from "../services/form-inputs";
import { loadComparablesInputs } from "../services/load-comparables";
import { parsePeerLines, PeerLinesError } from "../services/peer-lines";
import { requireUserDb } from "@/core/auth/require-user-db";

export interface ValuationFormState {
  status: "idle" | "error";
  message: string;
  values?: FormValues;
}

const MAX_SNAPSHOT_CHARS = 20_000;
const sydneyToday = () => dateInTimeZone(new Date(), "Australia/Sydney");

/** Values the form's inputs (DCF, or the explorer form when `method` is "risked_nav") and saves them as a new immutable version. */
export async function saveValuationAction(_prev: ValuationFormState, form: FormData): Promise<ValuationFormState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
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
    const explorer = values.method === "risked_nav";
    const inputs = explorer ? formToExplorerInputs(values) : formToInputs(values);
    const future = futureDateProblem({ asOf: meta.data.asOf, priceDate: inputs.priceDate }, sydneyToday());
    if (future) return { status: "error", message: future, values };
    const version = await valuationsRepository(db, user.id).saveVersion({
      securityId: meta.data.securityId,
      asOf: plainDate(meta.data.asOf),
      inputs,
      dataSnapshot: { ...dataSnapshot, enteredBy: "ollie", method: explorer ? "risked_nav" : "dcf" },
      notes: meta.data.notes,
      changeSummary: meta.data.changeSummary,
    });
    id = version.id;
    // Filled from a connector draft (issue #249): link the draft to the version ollie saved.
    const draftId = z.uuid().safeParse(values.draftId);
    if (draftId.success) await valuationDraftsRepository(db, user.id).markUsed(draftId.data, id);
    // Record the version's forward-looking statements in the predictions ledger now (#196);
    // the daily resolve-predictions job also catches any this misses.
    await predictionsRepository(db, user.id).syncFromValuations();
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
  const back = (error?: string) => `/valuation?security=${securityId}&show=peers${error ? `&peersError=${encodeURIComponent(error)}` : ""}#peers`;
  const ctx = await requireUserDb();
  if (!ctx.ok) redirect(back(ctx.message));
  const { db, user } = ctx;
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
  const back = (error?: string) => `/valuation?security=${securityId}&show=peers${error ? `&comparablesError=${encodeURIComponent(error)}` : ""}#comparables`;
  const ctx = await requireUserDb();
  if (!ctx.ok) redirect(back(ctx.message));
  const { db, user } = ctx;
  const asOf = z.iso.date().safeParse(form.get("asOf"));
  if (!asOf.success) redirect(back("Choose the date the valuation reflects."));
  const future = futureDateProblem({ asOf: asOf.data }, sydneyToday());
  if (future) redirect(back(future));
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

/** Discards a connector valuation draft (issue #249); nothing else changes. */
export async function discardValuationDraftAction(form: FormData): Promise<void> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return;
  const { db, user } = ctx;
  const parsed = z.object({ draftId: z.uuid(), securityId: z.uuid() }).safeParse({ draftId: form.get("draftId"), securityId: form.get("securityId") });
  if (!parsed.success) return;
  await valuationDraftsRepository(db, user.id).discard(parsed.data.draftId);
  revalidatePath("/valuation");
  redirect(`/valuation?security=${parsed.data.securityId}`);
}
