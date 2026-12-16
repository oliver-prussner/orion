"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { WatchlistNotFoundError, watchlistsRepository } from "@/core/db/repositories/watchlists";
import { getDb } from "@/core/db/server";
import { addToWatchlist, AddItemInput, WatchlistInputError } from "../services/watchlist-items";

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
  const user = await signedInUser();
  if (!user) return { status: "error", message: "Please sign in again." };
  const parsed = WatchlistInput.safeParse({ name: form.get("name"), description: optionalText(form.get("description")) });
  const values = { name: String(form.get("name") ?? ""), description: String(form.get("description") ?? "") };
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form.", values };
  let id: string;
  try {
    id = (await watchlistsRepository(getDb(), user.id).createWatchlist(parsed.data)).id;
  } catch (error) {
    if (isUniqueViolation(error, "watchlists_user_name_uq")) return { status: "error", message: "You already have a watchlist with that name.", values };
    throw error;
  }
  revalidatePath("/watchlists");
  redirect(`/watchlists?list=${id}`);
}

export async function addItemAction(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await signedInUser();
  if (!user) return { status: "error", message: "Please sign in again." };
  const parsed = AddItemInput.safeParse({
    watchlistId: form.get("watchlistId"),
    code: form.get("code"),
    securityName: optionalText(form.get("securityName")),
    note: optionalText(form.get("note")),
  });
  const values = Object.fromEntries(["code", "securityName", "note"].map((k) => [k, String(form.get(k) ?? "")]));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form.", values };
  const db = getDb();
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

export async function updateNoteAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const parsed = z
    .object({ id: z.uuid(), note: z.string().trim().max(500).optional() })
    .safeParse({ id: form.get("id"), note: optionalText(form.get("note")) });
  if (!user || !parsed.success) return;
  await watchlistsRepository(getDb(), user.id).updateItemNote(parsed.data.id, parsed.data.note ?? null);
  revalidatePath("/watchlists");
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
