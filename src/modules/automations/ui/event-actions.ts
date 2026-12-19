"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { automationsToday } from "@/core/automations";
import { EventError, eventsRepository } from "@/core/db/repositories/events";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { getDb } from "@/core/db/server";
import { EventFormError, parseEventForm } from "../services/event-form";
import { parseShareForm, ShareFormError } from "../services/share-form";
import type { FormState } from "./actions";
import { requireUserDb } from "@/core/auth/require-user-db";

const PATH = "/automations";
const Id = z.uuid();

/** Records an announcement ollie read, as a typed-in event (issue #199). */
export async function addEventAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  try {
    const { code, priceSensitive, ...entry } = parseEventForm(form, automationsToday());
    const security = (await securityMasterRepository(db).findActive("ASX", [code])).get(code);
    if (!security) return { status: "error", message: `Orion does not know the ASX code ${code} yet. Add it to a watchlist or import a trade first.` };
    await eventsRepository(db, user.id).addManual({ ...entry, kind: "announcement", materiality: priceSensitive ? "material" : "notable", securityIds: [security.id] });
  } catch (error) {
    if (error instanceof EventFormError || error instanceof EventError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath(PATH);
  return { status: "ok", message: "Announcement recorded. Event automations pick it up on their next run." };
}

export async function deleteEventAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const id = Id.safeParse(form.get("id"));
  if (!user || !id.success) return;
  await eventsRepository(getDb(), user.id).deleteManual(id.data);
  revalidatePath(PATH);
}

/** Saves a link shared from another app as a typed-in event (PWA share target, issue #199). */
export async function shareLinkAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  try {
    const share = parseShareForm(form, automationsToday());
    const security = (await securityMasterRepository(db).findActive(share.exchange, [share.code])).get(share.code);
    if (!security) return { status: "error", message: `Orion does not know ${share.code} on ${share.exchange} yet. Add it to a watchlist first.` };
    await eventsRepository(db, user.id).addManual({
      securityIds: [security.id],
      kind: "shared_link",
      category: "other",
      occurredOn: share.occurredOn,
      title: share.title,
      materiality: share.material ? "material" : "notable",
      sourceDescription: share.sourceDescription,
      url: share.url,
    });
  } catch (error) {
    if (error instanceof ShareFormError || error instanceof EventError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath(PATH);
  return { status: "ok", message: "Saved. It shows under Announcements and filings, and event automations pick it up." };
}
