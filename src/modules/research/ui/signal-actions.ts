"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUserDb } from "@/core/auth/require-user-db";
import { signalReviewsRepository } from "@/core/db/repositories/signal-reviews";

/** Drops a review ollie disagrees with; it stays stored but no longer counts towards a lesson. */
export async function rejectSignalReviewAction(form: FormData): Promise<void> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return;
  const reviewId = z.uuid().safeParse(form.get("reviewId"));
  if (!reviewId.success) return;
  await signalReviewsRepository(ctx.db, ctx.user.id).reject(reviewId.data);
  revalidatePath("/research", "layout");
}
