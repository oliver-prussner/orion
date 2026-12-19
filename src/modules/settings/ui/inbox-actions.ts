"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { inboxRepository } from "@/core/db/repositories/inbox";
import { requireUserDb } from "@/core/auth/require-user-db";

export type InboxKeyState = { status: "idle" | "error"; message: string } | { status: "created"; message: string; key: string };

/** Creates a delivery key for the Gmail script. The key is returned once and never stored in the clear. */
export async function createInboxKeyAction(_prev: InboxKeyState, form: FormData): Promise<InboxKeyState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const label = z.string().trim().min(1, "Give the key a name.").max(80).safeParse(form.get("label") || "Gmail script");
  if (!label.success) return { status: "error", message: label.error.issues[0]?.message ?? "Check the name." };
  const { key } = await inboxRepository(db, user.id).createKey(label.data);
  revalidatePath("/settings");
  return { status: "created", message: "Key created. Copy the script now: the key is not shown again.", key };
}

export async function revokeInboxKeyAction(form: FormData): Promise<void> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return;
  const { db, user } = ctx;
  const id = z.uuid().safeParse(form.get("keyId"));
  if (!id.success) throw new Error("Invalid key.");
  await inboxRepository(db, user.id).revokeKey(id.data);
  revalidatePath("/settings");
}
