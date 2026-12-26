"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUserDb } from "@/core/auth/require-user-db";
import { dateInTimeZone } from "@/core/finance";
import { recordMissingDividends } from "@/core/portfolio";

const Keys = z.array(z.string().max(100)).max(500);

/** Records the ticked dividends in the ledger, then goes to the message that says so (D-061). */
export async function recordDividendsAction(form: FormData): Promise<void> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return;
  const keys = Keys.safeParse(form.getAll("key"));
  if (!keys.success) return;
  const count = await recordMissingDividends(ctx.db, ctx.user.id, dateInTimeZone(new Date(), "Australia/Sydney"), keys.data);
  revalidatePath("/portfolio", "layout");
  revalidatePath("/");
  if (count > 0) redirect(`/portfolio/income?done=${Date.now()}#recorded-dividends`);
}
