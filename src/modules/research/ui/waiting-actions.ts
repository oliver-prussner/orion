"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUserDb } from "@/core/auth/require-user-db";
import { linkDraftsRepository } from "@/core/db/repositories/link-drafts";
import { RelationshipError } from "@/core/db/repositories/relationships";
import { setAsideDraftsRepository } from "@/core/db/repositories/set-aside-drafts";
import { dateInTimeZone } from "@/core/finance";
import type { ApprovalResult } from "@/lib/ui/approval";
import type { FormResult } from "@/lib/ui/result-form";
import { acceptCase } from "../services/accept-case";
import { refreshAfterQuality, refreshAfterStatements } from "../services/save-score-draft";

const RELOAD: ApprovalResult = { status: "error", message: "Reload the page and try again." };
const draftId = z.uuid().optional().transform((v) => v ?? null);
const WorkInput = z.object({ securityId: z.uuid(), statements: z.array(z.uuid()).max(50), research: draftId, valuation: draftId, bearCase: draftId, qualityScore: draftId, opportunityScore: draftId });

/** Accepts everything one card showed for a company, then works its saved scores out again with it. */
export async function acceptWorkAction(_prev: ApprovalResult, form: FormData): Promise<ApprovalResult> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const parsed = WorkInput.safeParse({ ...Object.fromEntries(form), statements: form.getAll("statements") });
  if (!parsed.success) return RELOAD;
  const { securityId, ...ids } = parsed.data;
  const now = new Date();
  const asked = Object.values(ids).flat().filter(Boolean).length;
  const { saved, problem } = await acceptCase(ctx.db, ctx.user.id, securityId, ids, now);
  const today = dateInTimeZone(now, "Australia/Sydney");
  if (saved > 0) await (ids.statements.length > 0 ? refreshAfterStatements(ctx.db, ctx.user.id, [securityId], today) : refreshAfterQuality(ctx.db, ctx.user.id, securityId, today));
  if (problem) return { status: "error", message: problem };
  if (asked === 0 || saved < asked) return { status: "error", message: `${saved} of ${asked} saved. The rest was already decided or a newer version has arrived. Reload the page to see what is left.` };
  return { status: "done", message: "Saved." };
}

const DismissInput = z.object({ securityId: z.uuid(), draftId: z.array(z.uuid()).min(1).max(100) });

async function changeDismissed(form: FormData, change: (repo: ReturnType<typeof setAsideDraftsRepository>, securityId: string, ids: readonly string[]) => Promise<void>, message: string): Promise<ApprovalResult> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const parsed = DismissInput.safeParse({ securityId: form.get("securityId"), draftId: form.getAll("draftId") });
  if (!parsed.success) return RELOAD;
  await change(setAsideDraftsRepository(ctx.db, ctx.user.id), parsed.data.securityId, parsed.data.draftId);
  return { status: "done", message };
}

/** Stops asking about the drafts one card showed. They stay on the company's page (D-143). */
export async function dismissWorkAction(_prev: ApprovalResult, form: FormData): Promise<ApprovalResult> {
  return changeDismissed(form, (repo, securityId, ids) => repo.setAside(securityId, ids), "Dismissed.");
}

/** Asks about them again. */
export async function bringBackWorkAction(_prev: ApprovalResult, form: FormData): Promise<ApprovalResult> {
  return changeDismissed(form, (repo, securityId, ids) => repo.bringBack(securityId, ids), "Back on the list.");
}

/** The same from the Dismissed list, which then moves the company back up the screen. */
export async function askAgainAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const { status, message } = await bringBackWorkAction(RELOAD, form);
  if (status !== "done") return { status: "error", message };
  revalidatePath("/research/waiting");
  return { status: "ok", message };
}

/** Records every proposed company link the card showed. One that no longer fits stays waiting, and the card says so. */
export async function acceptLinksAction(_prev: ApprovalResult, form: FormData): Promise<ApprovalResult> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const ids = z.array(z.uuid()).min(1).max(2000).safeParse(form.getAll("draftId"));
  if (!ids.success) return RELOAD;
  const repo = linkDraftsRepository(ctx.db, ctx.user.id);
  let added = 0;
  let why = "it was already decided";
  for (const id of ids.data) {
    try {
      if (await repo.accept(id)) added += 1;
    } catch (error) {
      if (!(error instanceof RelationshipError)) throw error;
      why = error.message;
    }
  }
  if (added === ids.data.length) return { status: "done", message: "Added." };
  return { status: "error", message: `${added} of ${ids.data.length} added. The last one left out: ${why} Reload the page to see what is left.` };
}
