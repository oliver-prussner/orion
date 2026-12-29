"use server";

import { z } from "zod";
import { requireUserDb } from "@/core/auth/require-user-db";
import { linkDraftsRepository } from "@/core/db/repositories/link-drafts";
import { RelationshipError } from "@/core/db/repositories/relationships";
import { dateInTimeZone } from "@/core/finance";
import type { ApprovalResult } from "@/lib/ui/approval";
import { acceptCase } from "../services/accept-case";
import { refreshAfterQuality } from "../services/save-score-draft";

const RELOAD: ApprovalResult = { status: "error", message: "Reload the page and try again." };
const draftId = z.uuid().optional().transform((v) => v ?? null);
const WorkInput = z.object({ securityId: z.uuid(), research: draftId, valuation: draftId, bearCase: draftId });

/** Accepts the report, valuation and case against that one card showed for a company, then scores it again with them. */
export async function acceptWorkAction(_prev: ApprovalResult, form: FormData): Promise<ApprovalResult> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const parsed = WorkInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return RELOAD;
  const { securityId, ...ids } = parsed.data;
  const now = new Date();
  const asked = Object.values(ids).filter(Boolean).length;
  const { saved, problem } = await acceptCase(ctx.db, ctx.user.id, securityId, { statements: [], qualityScore: null, opportunityScore: null, ...ids }, now);
  if (saved > 0) await refreshAfterQuality(ctx.db, ctx.user.id, securityId, dateInTimeZone(now, "Australia/Sydney"));
  if (problem) return { status: "error", message: problem };
  if (asked === 0 || saved < asked) return { status: "error", message: `${saved} of ${asked} saved. The rest was already decided or a newer version has arrived. Reload the page to see what is left.` };
  return { status: "done", message: "Saved." };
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
