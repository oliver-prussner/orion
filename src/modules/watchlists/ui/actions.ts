"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { automationsRepository } from "@/core/db/repositories/automations";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { WatchlistNotFoundError, watchlistsRepository } from "@/core/db/repositories/watchlists";
import { getDb } from "@/core/db/server";
import { MAX_WATCHLIST_CSV_BYTES, parseCommsecWatchlistCsv, WatchlistCsvError } from "../import/commsec-watchlist-csv";
import { parsePastedList, PastedListError } from "../import/pasted-list";
import { WATCHLIST_EXCHANGES, type WatchlistEntry } from "../import/watchlist-entry";
import { addToWatchlist, AddItemInput, importEntries, ItemFieldsInput, previewImport, WatchlistInputError, type ImportPreviewRow } from "../services/watchlist-items";
import { requireUserDb } from "@/core/auth/require-user-db";

export interface FormState {
  status: "idle" | "ok" | "error";
  message: string;
  /** What was typed, so a refused form can be shown again without retyping. */
  values?: Record<string, string>;
}

const optionalText = (value: FormDataEntryValue | null) => (typeof value === "string" && value.trim() ? value : undefined);

const WatchlistInput = z.object({
  name: z.string().trim().min(1, "Give the watchlist a name.").max(80, "Use at most 80 characters."),
  description: z.string().trim().max(200, "Use at most 200 characters for the description.").optional(),
});

function isUniqueViolation(error: unknown, constraint: string): boolean {
  return String((error as { cause?: unknown }).cause ?? error).includes(constraint);
}

export async function createWatchlistAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = WatchlistInput.safeParse({ name: form.get("name"), description: optionalText(form.get("description")) });
  const values = { name: String(form.get("name") ?? ""), description: String(form.get("description") ?? "") };
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form.", values };
  let id: string;
  try {
    id = (await watchlistsRepository(db, user.id).createWatchlist(parsed.data)).id;
  } catch (error) {
    if (isUniqueViolation(error, "watchlists_user_name_uq")) return { status: "error", message: "You already have a watchlist with that name.", values };
    throw error;
  }
  revalidatePath("/watchlists");
  redirect(`/watchlists?list=${id}`);
}

export async function addItemAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = AddItemInput.safeParse({
    watchlistId: form.get("watchlistId"),
    exchange: optionalText(form.get("exchange")),
    code: form.get("code"),
    securityName: optionalText(form.get("securityName")),
    note: optionalText(form.get("note")),
    entryPrice: optionalText(form.get("entryPrice")),
    targetPrice: optionalText(form.get("targetPrice")),
  });
  const values = Object.fromEntries(["exchange", "code", "securityName", "note", "entryPrice", "targetPrice"].map((k) => [k, String(form.get(k) ?? "")]));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form.", values };
  try {
    const { security } = await addToWatchlist({ watchlists: watchlistsRepository(db, user.id), securities: securityMasterRepository(db) }, user.id, parsed.data);
    revalidatePath("/watchlists");
    return { status: "ok", message: `Added ${security.ticker}.` };
  } catch (error) {
    if (error instanceof WatchlistInputError) return { status: "error", message: error.message, values };
    if (error instanceof WatchlistNotFoundError) return { status: "error", message: "That watchlist no longer exists." };
    if (isUniqueViolation(error, "watchlist_items_list_security_uq")) return { status: "error", message: `${parsed.data.code} is already on this watchlist.`, values };
    throw error;
  }
}

/** Adds a security picked from search results (it is already in the security master). */
export async function addSearchResultAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const parsed = z.object({ watchlistId: z.uuid(), securityId: z.uuid() }).safeParse({ watchlistId: form.get("watchlistId"), securityId: form.get("securityId") });
  if (!user || !parsed.success) return;
  const repo = watchlistsRepository(getDb(), user.id);
  const existing = await repo.listItems(parsed.data.watchlistId);
  if (!existing.some((v) => v.security.id === parsed.data.securityId)) {
    await repo.addItem(parsed.data);
  }
  revalidatePath("/watchlists");
  redirect(`/watchlists?list=${parsed.data.watchlistId}`);
}

/**
 * Turns on a daily "events" automation for one watchlist (#101): an alert for
 * each notable or material announcement or filing about its companies.
 */
export async function announcementAlertAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const parsed = z.object({ watchlistId: z.uuid() }).safeParse({ watchlistId: form.get("watchlistId") });
  if (!user || !parsed.success) return;
  const db = getDb();
  const list = await watchlistsRepository(db, user.id).getWatchlist(parsed.data.watchlistId);
  if (!list) return;
  const automations = automationsRepository(db, user.id);
  const existing = (await automations.list()).find((a) => a.kind === "events" && a.watchlistId === list.id);
  if (existing) {
    if (!existing.enabled) await automations.setEnabled(existing.id, true);
  } else {
    await automations.create({
      name: `Announcements: ${list.name}`.slice(0, 80),
      kind: "events",
      watchlistId: list.id,
      config: { lookbackDays: 1, materialOnly: false },
      schedule: "daily",
      minMateriality: "notable",
    });
  }
  revalidatePath("/watchlists");
  redirect(`/watchlists?list=${list.id}`);
}

export async function updateItemAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = ItemFieldsInput.safeParse({
    id: form.get("id"),
    note: optionalText(form.get("note")),
    entryPrice: optionalText(form.get("entryPrice")),
    targetPrice: optionalText(form.get("targetPrice")),
  });
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  const { id, note, entryPrice, targetPrice } = parsed.data;
  const hasPrice = Boolean(entryPrice || targetPrice);
  const row = await watchlistsRepository(db, user.id).updateItem(id, {
    note: note ?? null,
    entryPrice: entryPrice ?? null,
    targetPrice: targetPrice ?? null,
    ...(hasPrice ? {} : { priceCurrency: null }),
  });
  if (!row) return { status: "error", message: "That item is no longer on the watchlist." };
  revalidatePath("/watchlists");
  return { status: "ok", message: "Saved." };
}

export async function removeItemAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const id = z.uuid().safeParse(form.get("id"));
  if (!user || !id.success) return;
  await watchlistsRepository(getDb(), user.id).removeItem(id.data);
  revalidatePath("/watchlists");
}

export async function deleteWatchlistAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const id = z.uuid().safeParse(form.get("id"));
  if (!user || !id.success || form.get("confirm") !== "yes") return;
  await watchlistsRepository(getDb(), user.id).deleteWatchlist(id.data);
  revalidatePath("/watchlists");
  redirect("/watchlists");
}

export type ImportState =
  | { status: "idle" | "error" | "done"; message: string }
  | { status: "preview"; message: string; rows: ImportPreviewRow[] };

const ImportInput = z.discriminatedUnion("source", [
  z.object({
    watchlistId: z.uuid(),
    source: z.literal("csv"),
    file: z
      .instanceof(File, { message: "Choose the CSV file." })
      .refine((f) => f.size > 0, "The file is empty.")
      .refine((f) => f.size <= MAX_WATCHLIST_CSV_BYTES, "The file is larger than 256 KB.")
      .refine((f) => f.name.toLowerCase().endsWith(".csv") || f.type === "text/csv", "Choose a .csv file."),
  }),
  z.object({
    watchlistId: z.uuid(),
    source: z.literal("paste"),
    text: z.string().max(20_000, "Paste at most 20,000 characters at a time."),
    exchange: z.enum(WATCHLIST_EXCHANGES),
  }),
]);

/**
 * Imports a CommSec watchlist CSV or a pasted list into one watchlist: preview
 * first (writes nothing), then commit. The file or text is read again on commit.
 */
export async function importAction(_prev: ImportState, form: FormData): Promise<ImportState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = ImportInput.safeParse({
    watchlistId: form.get("watchlistId"),
    source: form.get("source"),
    file: form.get("file") ?? undefined,
    text: form.get("text") ?? "",
    exchange: form.get("exchange") ?? "ASX",
  });
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  const input = parsed.data;

  let entries: WatchlistEntry[];
  let context: string;
  try {
    if (input.source === "csv") {
      entries = parseCommsecWatchlistCsv(await input.file.text());
      context = `CommSec watchlist import ${input.file.name}`;
    } else {
      entries = parsePastedList(input.text, input.exchange);
      context = "pasted watchlist import";
    }
  } catch (error) {
    if (error instanceof WatchlistCsvError || error instanceof PastedListError) return { status: "error", message: error.message };
    throw error;
  }

  const deps = { watchlists: watchlistsRepository(db, user.id), securities: securityMasterRepository(db) };
  try {
    if (form.get("step") === "commit") {
      const { added, skipped, sectorsFilled } = await importEntries({ ...deps, sectors: sectorsRepository(db, user.id) }, user.id, input.watchlistId, entries, context);
      revalidatePath("/watchlists");
      revalidatePath("/portfolio/allocation");
      const sectors = sectorsFilled ? `; sector set for ${sectorsFilled} ${sectorsFilled === 1 ? "security" : "securities"} from the file` : "";
      return { status: "done", message: `Added ${added} ${added === 1 ? "security" : "securities"}${skipped ? `; ${skipped} already on the list` : ""}${sectors}.` };
    }
    const rows = await previewImport(deps, input.watchlistId, entries);
    const fresh = rows.filter((r) => r.status === "new").length;
    const unnamed = rows.filter((r) => r.status === "needs_name").length;
    return {
      status: "preview",
      message: unnamed
        ? `${unnamed} ${unnamed === 1 ? "code needs" : "codes need"} a company name before importing.`
        : `${fresh} ${fresh === 1 ? "security" : "securities"} to add.`,
      rows,
    };
  } catch (error) {
    if (error instanceof WatchlistInputError) return { status: "error", message: error.message };
    if (error instanceof WatchlistNotFoundError) return { status: "error", message: "That watchlist no longer exists." };
    throw error;
  }
}
