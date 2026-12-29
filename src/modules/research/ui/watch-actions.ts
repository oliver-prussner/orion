"use server";

import { z } from "zod";
import { requireUserDb } from "@/core/auth/require-user-db";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { WatchlistNotFoundError, watchlistsRepository } from "@/core/db/repositories/watchlists";
import type { FormResult } from "@/lib/ui/result-form";

const WatchInput = z.object({ securityId: z.uuid(), watchlistId: z.uuid().optional() });

/** Adds a company to the chosen watchlist, or to a first one made for it. The page keeps its place; the lists read afresh when opened. */
export async function watchCompanyAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const parsed = WatchInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: "Reload the page and try again." };
  const { securityId } = parsed.data;
  const lists = watchlistsRepository(ctx.db, ctx.user.id);
  if (!(await securityMasterRepository(ctx.db).findByIdsWithExchange([securityId])).has(securityId)) return { status: "error", message: "Orion doesn't have this company." };
  const watchlistId = parsed.data.watchlistId ?? (await lists.listWatchlists())[0]?.id ?? (await lists.createWatchlist({ name: "My watchlist" })).id;
  try {
    if (!(await lists.listItems(watchlistId)).some((i) => i.security.id === securityId)) await lists.addItem({ watchlistId, securityId });
  } catch (error) {
    if (error instanceof WatchlistNotFoundError) return { status: "error", message: "That watchlist no longer exists. Reload the page." };
    throw error;
  }
  return { status: "ok", message: "Added." };
}
