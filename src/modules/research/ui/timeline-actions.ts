"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUserDb } from "@/core/auth/require-user-db";
import { timelineRepository } from "@/core/db/repositories/timeline";

const Form = z.object({ securityId: z.uuid() });

/** Marks a company's "What changed" timeline as read now, so later changes show as new. */
export async function markTimelineSeenAction(form: FormData): Promise<void> {
  const ctx = await requireUserDb();
  const parsed = Form.safeParse({ securityId: form.get("securityId") });
  if (!ctx.ok || !parsed.success) return;
  await timelineRepository(ctx.db, ctx.user.id).markSeen(parsed.data.securityId);
  revalidatePath(`/research/security/${parsed.data.securityId}`);
}
