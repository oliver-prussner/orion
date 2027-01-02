"use server";

import { RESIDENT_TAX_BRACKETS } from "../services/tax-brackets";
import { fullDate } from "@/lib/ui/dates";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { investmentPolicyRepository, PolicyVersionError, SUGGESTED_POLICY } from "@/core/db/repositories/investment-policy";
import { inboxRepository } from "@/core/db/repositories/inbox";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { isSector, sectorsRepository, type Sector } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { getDb } from "@/core/db/server";
import { exactPriceText, groupDigits, LedgerError, priceText, toDecimal, type Decimal } from "@/core/finance";
import { readableCompanyName } from "@/core/research/company-name";
import type { ApprovalResult } from "@/lib/ui/approval";
import { PdfTextError } from "@/core/sources/pdf-text";
import { StatementError } from "../import/commsec-statement";
import { TradeConfirmationError } from "../import/commsec-trade-confirmation";
import { MAX_TRANSACTIONS_CSV_BYTES, TransactionsCsvError } from "../import/commsec-transactions-csv";
import {
  commitCommsecImport,
  ImportRefusedError,
  previewCommsecImport,
  type CommsecFile,
} from "../services/commsec-import";
import { checkHoldings } from "../services/holdings-check";
import { PolicyInput } from "../services/policy";
import { HoldingsCsvError, MAX_HOLDINGS_CSV_BYTES, parseCommsecHoldingsCsv } from "../import/commsec-holdings-csv";
import { addManualTransaction, ManualEntryError, ManualTransactionInput } from "../services/manual-entry";
import { BenchmarkInput, setAccountBenchmark } from "../services/benchmark";
import { requireUserDb } from "@/core/auth/require-user-db";

export interface FormState {
  status: "idle" | "ok" | "error";
  message: string;
}

const AccountInput = z.object({
  name: z.string().trim().min(1, "Give the account a name.").max(80, "Use at most 80 characters."),
  broker: z.string().trim().max(80).optional(),
  baseCurrency: z.enum(["AUD"]),
});

export async function createAccountAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = AccountInput.safeParse({
    name: form.get("name"),
    broker: form.get("broker") || undefined,
    baseCurrency: form.get("baseCurrency"),
  });
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  try {
    await portfolioRepository(db, user.id).createAccount(parsed.data);
  } catch (error) {
    if (String((error as { cause?: unknown }).cause ?? error).includes("accounts_user_name_uq")) {
      return { status: "error", message: "You already have an account with that name." };
    }
    throw error;
  }
  revalidatePath("/portfolio", "layout");
  return { status: "ok", message: `Added ${parsed.data.name}.` };
}

const ImportInput = z.object({
  accountId: z.uuid(),
  kind: z.enum(["statement", "contract_note", "transactions_csv"]),
  file: z
    .instanceof(File, { message: "Choose a file." })
    .refine((f) => f.size > 0, "The file is empty.")
    .refine((f) => f.size <= 5 * 1024 * 1024, "The file is larger than 5 MB."),
}).superRefine(({ kind, file }, ctx) => {
  const name = file.name.toLowerCase();
  if (kind === "transactions_csv") {
    if (!name.endsWith(".csv")) ctx.addIssue({ code: "custom", path: ["file"], message: "Choose the CSV file CommSec downloads." });
    else if (file.size > MAX_TRANSACTIONS_CSV_BYTES) ctx.addIssue({ code: "custom", path: ["file"], message: "The CSV file is larger than 1 MB." });
  } else if (!(file.type === "application/pdf" || name.endsWith(".pdf"))) {
    ctx.addIssue({ code: "custom", path: ["file"], message: "Choose a PDF file." });
  }
});

/** Plain values only: what the browser needs to show the preview. */
export interface PreviewRowView {
  reference: string;
  type: "buy" | "sell";
  code: string;
  securityName: string;
  newSecurity: boolean;
  tradeDate: string;
  settlementDate: string | null;
  quantity: string;
  price: string;
  amount: string;
  fees: string;
  alreadyImported: boolean;
}

export type ImportState =
  | { status: "idle" | "error"; message: string }
  | { status: "preview"; message: string; rows: PreviewRowView[]; notes: string[]; previouslyImported: boolean }
  | { status: "done"; message: string };

async function readImport(form: FormData): Promise<{ userId: string; accountId: string; file: CommsecFile } | { error: string }> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { error: ctx.message };
  const { user } = ctx;
  const parsed = ImportInput.safeParse({ accountId: form.get("accountId"), kind: form.get("kind"), file: form.get("file") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const { accountId, kind, file } = parsed.data;
  return { userId: user.id, accountId, file: { kind, fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } };
}

function deps(userId: string) {
  const db = getDb();
  return { portfolio: portfolioRepository(db, userId), securities: securityMasterRepository(db) };
}

/** Problems with the document itself, shown to the user as they are. */
function documentProblem(error: unknown): string | null {
  if (error instanceof TradeConfirmationError || error instanceof StatementError || error instanceof TransactionsCsvError || error instanceof ImportRefusedError) return error.message;
  if (error instanceof TypeError && /encoded data/i.test(error.message)) return "The CSV file is not plain text (UTF-8).";
  if (error instanceof PdfTextError) return `The PDF could not be read: ${error.message}`;
  return null;
}

export async function importAction(_prev: ImportState, form: FormData): Promise<ImportState> {
  const input = await readImport(form);
  if ("error" in input) return { status: "error", message: input.error };
  const step = form.get("step");
  try {
    if (step === "commit") {
      const result = await commitCommsecImport(deps(input.userId), input.userId, input.accountId, input.file);
      revalidatePath("/portfolio", "layout");
      const skipped = result.skippedReferences.length;
      return {
        status: "done",
        message: `Imported ${result.inserted.length} trade${result.inserted.length === 1 ? "" : "s"}${skipped ? `; ${skipped} already in the account were left as they were` : ""}.`,
      };
    }
    const preview = await previewCommsecImport(deps(input.userId), input.accountId, input.file);
    const rows: PreviewRowView[] = preview.rows.map((r) => ({
      reference: r.draft.externalReference,
      type: r.draft.type,
      code: r.draft.code,
      securityName: readableCompanyName(r.security.name),
      newSecurity: r.security.status === "new",
      tradeDate: r.draft.tradeDate,
      settlementDate: r.draft.settlementDate,
      quantity: groupDigits(toDecimal(r.draft.quantity), toDecimal(r.draft.quantity).decimalPlaces()),
      price: exactPriceText(toDecimal(r.draft.price), r.draft.currency),
      amount: priceText(toDecimal(r.draft.amount), r.draft.currency),
      fees: priceText(toDecimal(r.draft.fees), r.draft.currency),
      alreadyImported: r.status === "already_imported",
    }));
    const fresh = rows.filter((r) => !r.alreadyImported).length;
    return {
      status: "preview",
      message: preview.previousImportAt
        ? "This file has already been imported."
        : `${fresh} new trade${fresh === 1 ? "" : "s"} to import${rows.length > fresh ? `, ${rows.length - fresh} already in the account` : ""}.`,
      rows,
      notes: preview.notes,
      previouslyImported: preview.previousImportAt !== null,
    };
  } catch (error) {
    const problem = documentProblem(error);
    if (problem) return { status: "error", message: problem };
    console.error(error);
    return { status: "error", message: "Something went wrong reading that file. Nothing was saved." };
  }
}

export async function addTransactionAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { user } = ctx;
  // Only the fields the chosen type uses are read; empty optional fields arrive as "".
  const parsed = ManualTransactionInput.safeParse(Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string")));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  try {
    await addManualTransaction(deps(user.id), user.id, parsed.data);
  } catch (error) {
    if (error instanceof ManualEntryError) return { status: "error", message: error.message };
    const text = String((error as { cause?: unknown }).cause ?? error);
    if (text.includes("transactions_account_reference_uq")) return { status: "error", message: "A transaction with that reference is already in the account." };
    console.error(error);
    return { status: "error", message: "The transaction could not be saved." };
  }
  revalidatePath("/portfolio", "layout");
  return { status: "ok", message: "Saved." };
}

export async function deleteTransactionAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const id = z.uuid().safeParse(form.get("id"));
  if (!user || !id.success) return;
  await portfolioRepository(getDb(), user.id).deleteTransaction(id.data);
  revalidatePath("/portfolio", "layout");
}

export interface HoldingsCheckRowView {
  code: string;
  brokerUnits: string | null;
  orionUnits: string | null;
  brokerAverageCost: string | null;
  orionAverageCost: string | null;
  status: "match" | "units_differ" | "only_at_broker" | "only_in_orion";
}

export type HoldingsCheckState =
  | { status: "idle" | "error"; message: string }
  | { status: "checked"; message: string; asOf: string; rows: HoldingsCheckRowView[] };

const HoldingsInput = z.object({
  accountId: z.uuid(),
  file: z
    .instanceof(File, { message: "Choose the CSV file." })
    .refine((f) => f.size > 0 && f.size <= MAX_HOLDINGS_CSV_BYTES, "That file is empty or too large to be a holdings download.")
    .refine((f) => f.name.toLowerCase().endsWith(".csv"), "Choose a .csv file."),
});

export async function checkHoldingsAction(_prev: HoldingsCheckState, form: FormData): Promise<HoldingsCheckState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { user } = ctx;
  const parsed = HoldingsInput.safeParse({ accountId: form.get("accountId"), file: form.get("file") });
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  try {
    const broker = parseCommsecHoldingsCsv(await parsed.data.file.text());
    const check = await checkHoldings(deps(user.id), parsed.data.accountId, broker);
    const fixed = (d: { toFixed: (n: number) => string } | null, n: number) => (d ? d.toFixed(n) : null);
    const differ = check.rows.filter((r) => r.status !== "match").length;
    return {
      status: "checked",
      asOf: check.asOf,
      message: check.allUnitsMatch
        ? `Every holding matches CommSec as of ${fullDate(check.asOf)}.`
        : `${differ} holding${differ === 1 ? " differs" : "s differ"} from CommSec as of ${fullDate(check.asOf)}.`,
      rows: check.rows.map((r) => ({
        code: r.code,
        status: r.status,
        brokerUnits: fixed(r.brokerUnits, 0),
        orionUnits: fixed(r.orionUnits, 0),
        brokerAverageCost: fixed(r.brokerAverageCost, 3),
        orionAverageCost: fixed(r.orionAverageCost, 3),
      })),
    };
  } catch (error) {
    if (error instanceof HoldingsCsvError) return { status: "error", message: error.message };
    if (error instanceof LedgerError) return { status: "error", message: `Orion's holdings cannot be worked out yet: ${error.message}` };
    console.error(error);
    return { status: "error", message: "The check could not be run." };
  }
}

export async function setBenchmarkAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = BenchmarkInput.safeParse({ accountId: form.get("accountId"), code: form.get("code") ?? "", name: form.get("name") ?? "" });
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  try {
    const message = await setAccountBenchmark(
      { portfolio: portfolioRepository(db, user.id), securities: securityMasterRepository(db) },
      user.id,
      parsed.data,
    );
    revalidatePath("/portfolio", "layout");
    return { status: "ok", message };
  } catch (error) {
    if (error instanceof ManualEntryError) return { status: "error", message: error.message };
    throw error;
  }
}

const SectorInput = z.object({
  securityId: z.uuid(),
  sector: z.string().refine((s) => s === "" || isSector(s), "Pick a sector from the list."),
});

/** Sets or clears one security's sector (issue #37). Plain form post; the allocation page re-renders. */
export async function setSectorAction(form: FormData): Promise<void> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return;
  const { db, user } = ctx;
  const parsed = SectorInput.safeParse({ securityId: form.get("securityId"), sector: form.get("sector") ?? "" });
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid sector.");
  const sector = parsed.data.sector === "" ? null : (parsed.data.sector as Sector);
  await sectorsRepository(db, user.id).set(parsed.data.securityId, sector);
  revalidatePath("/portfolio/allocation");
}

/** Saves a new investment policy version (issue #189). */
export async function savePolicyAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const field = (name: string) => String(form.get(name) ?? "");
  const parsed = PolicyInput.safeParse({
    goals: field("goals"),
    horizonYears: field("horizonYears"),
    maxPositionPercent: field("maxPositionPercent"),
    maxSectorPercent: field("maxSectorPercent"),
    maxSpeculativePercent: field("maxSpeculativePercent"),
    requiredReturnPercent: field("requiredReturnPercent"),
    bearCaseMaxAgeDays: field("bearCaseMaxAgeDays"),
    averagingDownFallPercent: field("averagingDownFallPercent"),
    marginalTaxRatePercent: field("marginalTaxRatePercent"),
    otherRules: field("otherRules"),
    changeSummary: field("changeSummary"),
  });
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  try {
    const saved = await investmentPolicyRepository(db, user.id).saveVersion(parsed.data);
    revalidatePath("/portfolio/policy");
    return { status: "ok", message: `Saved as version ${saved.versionNumber}.` };
  } catch (error) {
    if (error instanceof PolicyVersionError) return { status: "error", message: error.message };
    throw error;
  }
}

/** Says yes to Orion's suggested rules as they stand. The card on the screen shows the result, so nothing is reloaded here. */
export async function acceptSuggestedRulesAction(): Promise<ApprovalResult> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const repo = investmentPolicyRepository(db, user.id);
  if (await repo.current()) return { status: "error", message: "You already saved your own rules. Reload the page to see them." };
  const text = (v: Decimal | null) => v?.toString() ?? null;
  const s = SUGGESTED_POLICY;
  await repo.saveVersion({
    goals: s.goals,
    horizonYears: s.horizonYears,
    maxPositionPercent: text(s.maxPositionPercent),
    maxSectorPercent: text(s.maxSectorPercent),
    maxSpeculativePercent: text(s.maxSpeculativePercent),
    requiredReturnPercent: text(s.requiredReturnPercent),
    otherRules: s.otherRules,
    changeSummary: "Accepted Orion's suggested rules",
  });
  return { status: "done", message: "Your rules are saved" };
}

/** Saves only the marginal tax rate, picked by income. The other rules stay as they are; Orion's suggested ones are saved with it when ollie has none, and the form says so (D-204). */
export async function saveTaxRateAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const rate = z.enum(RESIDENT_TAX_BRACKETS.map((b) => b.ratePercent)).safeParse(form.get("rate"));
  if (!rate.success) return { status: "error", message: "Choose your income first." };
  const repo = investmentPolicyRepository(db, user.id);
  const saved = await repo.current();
  const text = (v: Decimal | null) => v?.toString() ?? null;
  const p = saved ?? SUGGESTED_POLICY;
  try {
    await repo.saveVersion({
      goals: p.goals,
      horizonYears: p.horizonYears,
      maxPositionPercent: text(p.maxPositionPercent),
      maxSectorPercent: text(p.maxSectorPercent),
      maxSpeculativePercent: text(p.maxSpeculativePercent),
      requiredReturnPercent: text(p.requiredReturnPercent),
      bearCaseMaxAgeDays: p.bearCaseMaxAgeDays,
      averagingDownFallPercent: text(p.averagingDownFallPercent),
      marginalTaxRatePercent: rate.data,
      otherRules: p.otherRules,
      changeSummary: saved ? "Saved the marginal tax rate" : "Saved the marginal tax rate, with Orion's suggested rules",
    });
  } catch (error) {
    if (error instanceof PolicyVersionError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath("/portfolio", "layout");
  return { status: "ok", message: "Saved." };
}

export type InboxNoteState = { status: "idle" | "ok" | "error"; message: string };

const InboxNoteInput = z.object({ documentId: z.uuid(), accountId: z.uuid().optional(), step: z.enum(["import", "dismiss"]) });

/** Imports a contract note that arrived from Gmail into an account, or dismisses it (issue #30). */
export async function inboxNoteAction(_prev: InboxNoteState, form: FormData): Promise<InboxNoteState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = InboxNoteInput.safeParse({ documentId: form.get("documentId"), accountId: form.get("accountId") || undefined, step: form.get("step") });
  if (!parsed.success) return { status: "error", message: "Choose an account first." };
  const inbox = inboxRepository(db, user.id);
  if (parsed.data.step === "dismiss") {
    await inbox.close(parsed.data.documentId, "dismissed");
    revalidatePath("/portfolio", "layout");
    return { status: "ok", message: "Dismissed." };
  }
  if (!parsed.data.accountId) return { status: "error", message: "Choose an account first." };
  const document = await inbox.file(parsed.data.documentId);
  if (!document || document.summary.status !== "pending") return { status: "error", message: "That note is no longer waiting." };
  try {
    const result = await commitCommsecImport(deps(user.id), user.id, parsed.data.accountId, {
      kind: "contract_note",
      fileName: document.summary.fileName,
      bytes: document.content,
    });
    await inbox.close(document.summary.id, "imported");
    revalidatePath("/portfolio", "layout");
    return {
      status: "ok",
      message: result.inserted.length > 0 ? "Imported." : "This trade was already in the account, so nothing was added.",
    };
  } catch (error) {
    if (error instanceof ImportRefusedError && error.message === "This file has already been imported.") {
      await inbox.close(document.summary.id, "imported");
      revalidatePath("/portfolio", "layout");
      return { status: "ok", message: "This note was already imported, so nothing was added." };
    }
    const problem = documentProblem(error);
    if (problem) return { status: "error", message: problem };
    console.error(error);
    return { status: "error", message: "The note could not be imported. Nothing was saved." };
  }
}
