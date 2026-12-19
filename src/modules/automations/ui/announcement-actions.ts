"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { automationsToday } from "@/core/automations";
import { AnnouncementError, announcementsRepository } from "@/core/db/repositories/announcements";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { getDb } from "@/core/db/server";
import { AnnouncementFormError, parseAnnouncementForm } from "../services/announcement-form";
import type { FormState } from "./actions";

const PATH = "/automations";
const Id = z.uuid();

export async function addAnnouncementAction(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await signedInUser();
  if (!user) return { status: "error", message: "Please sign in again." };
  const db = getDb();
  try {
    const { code, ...entry } = parseAnnouncementForm(form, automationsToday());
    const security = (await securityMasterRepository(db).findActive("ASX", [code])).get(code);
    if (!security) return { status: "error", message: `Orion does not know the ASX code ${code} yet. Add it to a watchlist or import a trade first.` };
    await announcementsRepository(db, user.id).addManual({ ...entry, securityId: security.id });
  } catch (error) {
    if (error instanceof AnnouncementFormError || error instanceof AnnouncementError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath(PATH);
  return { status: "ok", message: "Announcement recorded. Announcement automations pick it up on their next run." };
}

export async function deleteAnnouncementAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const id = Id.safeParse(form.get("id"));
  if (!user || !id.success) return;
  await announcementsRepository(getDb(), user.id).deleteManual(id.data);
  revalidatePath(PATH);
}
