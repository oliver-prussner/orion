"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { PeerSetInputError, peerSetsRepository } from "@/core/db/repositories/peer-sets";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { valuationsRepository, ValuationVersionError } from "@/core/db/repositories/valuations";
import { getDb } from "@/core/db/server";
import { plainDate, ValuationError } from "@/core/finance";
import { formToInputs, ValuationFormError, type FormValues } from "../services/form-inputs";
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
