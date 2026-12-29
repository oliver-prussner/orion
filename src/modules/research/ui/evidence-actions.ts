"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { ClaimOutcomeError, evidenceChecksRepository } from "@/core/db/repositories/evidence-checks";
import { requireUserDb } from "@/core/auth/require-user-db";
import { researchRepository } from "@/core/db/repositories/research";
import { getDb } from "@/core/db/server";
import { matchExcerpts } from "@/core/research/evidence-status";
import { checkSourceUrl } from "@/core/sources/check-url";
import type { ApprovalResult } from "@/lib/ui/approval";

/** At most this many sources are fetched per click, in parallel, to stay inside a request's time. */
const MAX_SOURCES_PER_CHECK = 15;

/** Claims are read on a research version's page or a bear case's; the id belongs to one of them. */
function revalidateClaims(id: string): void {
  revalidatePath(`/research/${id}`);
  revalidatePath(`/research/bear-case/${id}`);
}

/** Fetches every cited source of a version once and records what came back (I1, D-038). */
export async function checkSourcesAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const versionId = z.uuid().safeParse(form.get("versionId"));
  if (!user || !versionId.success) return;
  const db = getDb();
  const view = await researchRepository(db, user.id).getVersion(versionId.data);
  if (!view) return;
  const claims = view.sections.flatMap((s) => s.claims);
  const bySource = new Map<string, { url: string; excerpts: string[] }>();
  for (const c of claims) {
    if (!c.source?.url) continue;
    const entry = bySource.get(c.source.id) ?? { url: c.source.url, excerpts: [] };
    if (c.excerpt) entry.excerpts.push(c.excerpt);
    bySource.set(c.source.id, entry);
  }
  const repo = evidenceChecksRepository(db, user.id);
  await Promise.all(
    [...bySource].slice(0, MAX_SOURCES_PER_CHECK).map(async ([sourceId, { url, excerpts }]) => {
      const check = await checkSourceUrl(url);
      await repo.recordSourceCheck(sourceId, check, matchExcerpts(check, excerpts));
    }),
  );
  revalidatePath(`/research/${versionId.data}`);
}

const Review = z.object({
  versionId: z.uuid(),
  claimId: z.uuid(),
  verdict: z.enum(["checked", "outdated", "conflicting"]),
});

/** Records ollie's verdict on one claim. Claims themselves stay as imported. */
export async function reviewClaimAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const parsed = Review.safeParse(Object.fromEntries(form));
  if (!user || !parsed.success) return;
  await evidenceChecksRepository(getDb(), user.id).reviewClaim(parsed.data.claimId, parsed.data.verdict);
  revalidateClaims(parsed.data.versionId);
}

const Decide = z.object({ versionId: z.uuid(), checkId: z.uuid(), decision: z.enum(["accept", "dismiss"]) });

/** Accepts or dismisses a claim check Claude saved through the connector (issue #238, D-044). */
export async function decideClaimCheckAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const parsed = Decide.safeParse(Object.fromEntries(form));
  if (!user || !parsed.success) return;
  const repo = evidenceChecksRepository(getDb(), user.id);
  if (parsed.data.decision === "accept") await repo.acceptClaimCheck(parsed.data.checkId);
  else await repo.dismissClaimCheck(parsed.data.checkId);
  revalidateClaims(parsed.data.versionId);
}

/** At most this many checks are accepted per press; one company's report and bear case have about 80. */
const MAX_CHECKS_PER_PRESS = 20_000;
const ShownChecks = z
  .string()
  .transform((s) => s.split(","))
  .pipe(z.array(z.uuid()).min(1).max(MAX_CHECKS_PER_PRESS));

/** Accepts every waiting check on the card that found its claim in the source (D-091). */
export async function acceptMatchingChecksAction(_prev: ApprovalResult, form: FormData): Promise<ApprovalResult> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const ids = ShownChecks.safeParse(form.get("checkIds"));
  if (!ids.success) return { status: "error", message: "Reload the page and try again." };
  const accepted = await evidenceChecksRepository(ctx.db, ctx.user.id).acceptSupportedChecks(ids.data);
  if (accepted < ids.data.length) return { status: "error", message: `${accepted} accepted. The other ${ids.data.length - accepted} changed since this page opened. Reload it to see them.` };
  return { status: "done", message: "Accepted." };
}

export type OutcomeState = { status: "idle" | "ok" | "error"; message: string };

const OutcomeForm = z.object({
  versionId: z.uuid(),
  claimId: z.uuid(),
  outcome: z.enum(["right", "partly", "wrong"], { message: "Choose whether it came true." }),
  resolvedOn: z.iso.date({ message: "Enter the date it was settled." }),
  evidence: z.string({ message: "Say what showed it." }).trim().min(1, "Say what showed it.").max(300, "Use at most 300 characters."),
});

/** Records whether a forward-looking claim came true, for its publisher's track record (spec §18). */
export async function recordClaimOutcomeAction(_prev: OutcomeState, form: FormData): Promise<OutcomeState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const parsed = OutcomeForm.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  const { versionId, ...input } = parsed.data;
  try {
    await evidenceChecksRepository(ctx.db, ctx.user.id).recordClaimOutcome(input);
  } catch (error) {
    if (error instanceof ClaimOutcomeError) return { status: "error", message: error.message };
    throw error;
  }
  revalidateClaims(versionId);
  revalidatePath("/research/sources");
  return { status: "ok", message: "Outcome recorded." };
}
