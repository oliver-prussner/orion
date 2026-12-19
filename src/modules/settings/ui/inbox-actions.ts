"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { inboxRepository } from "@/core/db/repositories/inbox";
import { getDb } from "@/core/db/server";

export type InboxKeyState = { status: "idle" | "error"; message: string } | { status: "created"; message: string; key: string };

/** Creates a delivery key for the Gmail script. The key is returned once and never stored in the clear. */
export async function createInboxKeyAction(_prev: InboxKeyState, form: FormData): Promise<InboxKeyState> {
  const user = await signedInUser();
  if (!user) return { status: "error", message: "Please sign in again." };
  const label = z.string().trim().min(1, "Give the key a name.").max(80).safeParse(form.get("label") || "Gmail script");
  if (!label.success) return { status: "error", message: label.error.issues[0]?.message ?? "Check the name." };
  const { key } = await inboxRepository(getDb(), user.id).createKey(label.data);
  revalidatePath("/settings");
  return { status: "created", message: "Key created. Copy the script now: the key is not shown again.", key };
}

export async function revokeInboxKeyAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  if (!user) return;
  const id = z.uuid().safeParse(form.get("keyId"));
  if (!id.success) throw new Error("Invalid key.");
  await inboxRepository(getDb(), user.id).revokeKey(id.data);
  revalidatePath("/settings");
}
