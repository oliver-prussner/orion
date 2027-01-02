"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { automationRunDeps, automationsToday, runAutomation } from "@/core/automations";
import { automationsRepository, type AutomationsRepository } from "@/core/db/repositories/automations";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { pushSubscriptionsRepository } from "@/core/db/repositories/push-subscriptions";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { getDb } from "@/core/db/server";
import { pushAlerts, vapidConfigFromEnv, webPushSender } from "@/core/notifications/push";
import { AutomationFormError, parseAutomationForm } from "../services/automation-form";
import { requireUserDb } from "@/core/auth/require-user-db";
import type { ApprovalResult } from "@/lib/ui/approval";

export interface FormState {
  status: "idle" | "ok" | "error";
  message: string;
}

const PATH = "/automations";
const Id = z.uuid();

export async function createAutomationAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  try {
    const { input, code } = parseAutomationForm(form);
    let securityId: string | null = null;
    if (code) {
      const found = (await securityMasterRepository(db).findActive("ASX", [code])).get(code);
      if (!found) return { status: "error", message: `Orion does not know the ASX code ${code} yet. Add it to a watchlist or import a trade first.` };
      securityId = found.id;
    }
    if (input.watchlistId && !(await watchlistsRepository(db, user.id).getWatchlist(input.watchlistId))) {
      return { status: "error", message: "That watchlist no longer exists." };
    }
    if (input.accountId && !(await portfolioRepository(db, user.id).getAccount(input.accountId))) {
      return { status: "error", message: "That account no longer exists." };
    }
    await automationsRepository(db, user.id).create({ ...input, securityId });
  } catch (error) {
    if (error instanceof AutomationFormError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath(PATH);
  return { status: "ok", message: "Now watching. It is checked at the next set time, or press Check now." };
}

async function withAutomation(form: FormData, fn: (userId: string, id: string) => Promise<void>) {
  const user = await signedInUser();
  const id = Id.safeParse(form.get("id"));
  if (!user || !id.success) return;
  await fn(user.id, id.data);
  revalidatePath(PATH);
  revalidatePath("/digest");
}

export async function toggleAutomationAction(form: FormData): Promise<void> {
  await withAutomation(form, async (userId, id) => {
    await automationsRepository(getDb(), userId).setEnabled(id, form.get("enabled") === "true");
  });
}

export async function deleteAutomationAction(form: FormData): Promise<void> {
  await withAutomation(form, async (userId, id) => {
    await automationsRepository(getDb(), userId).delete(id);
  });
}

/** Runs one automation now (a manual run; it does not stop the scheduled run that day). */
export async function runNowAction(form: FormData): Promise<void> {
  await withAutomation(form, async (userId, id) => {
    const db = getDb();
    const automation = await automationsRepository(db, userId).get(id);
    if (!automation) return;
    await runAutomation(automationRunDeps(db, userId), automation, { trigger: "manual", runDate: automationsToday() });
  });
}

/**
 * Says whether one alert was useful, which also finishes it (D-205). The screens are not refreshed here, so the card can show
 * "Done" with its Undo where it stands; the lists catch up on the next visit.
 */
export async function alertDoneAction(_prev: ApprovalResult, form: FormData): Promise<ApprovalResult> {
  const rating = form.get("rating");
  if (rating !== "worth_reading" && rating !== "not_useful") return { status: "error", message: "Choose Useful or Not useful." };
  return changeAlert(form, async (repo, id) => {
    await repo.rateAlert(id, rating);
    return { status: "done", message: "" };
  });
}

/** The Undo on a finished alert: it is new again and has no rating. */
export async function alertNotDoneAction(_prev: ApprovalResult, form: FormData): Promise<ApprovalResult> {
  return changeAlert(form, async (repo, id) => {
    await repo.markUnread(id);
    return { status: "done", message: "" };
  });
}

async function changeAlert(form: FormData, change: (repo: AutomationsRepository, id: string) => Promise<ApprovalResult>): Promise<ApprovalResult> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const id = Id.safeParse(form.get("id"));
  if (!id.success) return { status: "error", message: "That alert no longer exists." };
  return change(automationsRepository(ctx.db, ctx.user.id), id.data);
}

/** Rates an alert for the proof-of-value check (D-033): was it worth reading? */
export async function rateAlertAction(form: FormData): Promise<void> {
  const rating = form.get("rating");
  if (rating !== "worth_reading" && rating !== "not_useful") return;
  await withAutomation(form, async (userId, id) => {
    await automationsRepository(getDb(), userId).rateAlert(id, rating);
  });
}

export async function dismissAlertAction(form: FormData): Promise<void> {
  await withAutomation(form, async (userId, id) => {
    await automationsRepository(getDb(), userId).dismiss(id);
  });
}

/** Marks every alert that was new when the screen opened as done. */
export async function markAllReadAction(form: FormData): Promise<void> {
  const openedAt = z.iso.datetime().safeParse(form.get("openedAt"));
  if (!openedAt.success) return;
  const ctx = await requireUserDb();
  if (!ctx.ok) return;
  const { db, user } = ctx;
  await automationsRepository(db, user.id).markAllRead(new Date(openedAt.data));
  revalidatePath(PATH);
}

const PushInput = z.object({
  endpoint: z.url().startsWith("https://").max(1000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
  label: z.string().trim().min(1, "Name this device.").max(60, "Use at most 60 characters."),
  minMateriality: z.enum(["info", "notable", "material"]),
});

/** Saves this browser's push subscription (sent by the notifications panel after the browser grants permission). */
export async function savePushSubscriptionAction(input: unknown): Promise<FormState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = PushInput.safeParse(input);
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "The browser sent an unexpected subscription." };
  try {
    await pushSubscriptionsRepository(db, user.id).save({ ...parsed.data.keys, endpoint: parsed.data.endpoint, label: parsed.data.label, minMateriality: parsed.data.minMateriality });
  } catch (error) {
    if (error instanceof Error && error.message.includes("another user")) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath(PATH);
  return { status: "ok", message: "Notifications are on for this device." };
}

export async function removePushSubscriptionAction(form: FormData): Promise<void> {
  await withAutomation(form, async (userId, id) => {
    await pushSubscriptionsRepository(getDb(), userId).remove(id);
  });
}

/** Sends a test notification to every device of the user. */
export async function sendTestPushAction(): Promise<void> {
  const user = await signedInUser();
  const vapid = vapidConfigFromEnv();
  if (!user || !vapid) return;
  await pushAlerts({ devices: pushSubscriptionsRepository(getDb(), user.id), send: webPushSender(vapid) }, [
    { id: `test-${Date.now()}`, title: "Orion test notification", materiality: "material" },
  ]);
  revalidatePath(PATH);
}
