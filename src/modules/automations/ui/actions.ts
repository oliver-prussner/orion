"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { automationRunDeps, automationsToday, runAutomation } from "@/core/automations";
import { automationsRepository } from "@/core/db/repositories/automations";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { getDb } from "@/core/db/server";
import { AutomationFormError, parseAutomationForm } from "../services/automation-form";

export interface FormState {
  status: "idle" | "ok" | "error";
  message: string;
}

const PATH = "/automations";
const Id = z.uuid();

export async function createAutomationAction(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await signedInUser();
  if (!user) return { status: "error", message: "Please sign in again." };
  const db = getDb();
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
  return { status: "ok", message: "Automation added. It runs at the next scheduled time, or press Run now." };
}

async function withAutomation(form: FormData, fn: (userId: string, id: string) => Promise<void>) {
  const user = await signedInUser();
  const id = Id.safeParse(form.get("id"));
  if (!user || !id.success) return;
  await fn(user.id, id.data);
  revalidatePath(PATH);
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

export async function markAlertReadAction(form: FormData): Promise<void> {
  await withAutomation(form, async (userId, id) => {
    await automationsRepository(getDb(), userId).markRead([id]);
  });
}

export async function dismissAlertAction(form: FormData): Promise<void> {
  await withAutomation(form, async (userId, id) => {
    await automationsRepository(getDb(), userId).dismiss(id);
  });
}

export async function markAllReadAction(): Promise<void> {
  const user = await signedInUser();
  if (!user) return;
  const repo = automationsRepository(getDb(), user.id);
  const unread = (await repo.listAlerts()).filter((a) => !a.readAt).map((a) => a.id);
  await repo.markRead(unread);
  revalidatePath(PATH);
}
