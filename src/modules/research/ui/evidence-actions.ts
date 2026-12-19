"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { evidenceChecksRepository } from "@/core/db/repositories/evidence-checks";
import { researchRepository } from "@/core/db/repositories/research";
import { getDb } from "@/core/db/server";
import { matchExcerpts } from "@/core/research/evidence-status";
import { checkSourceUrl } from "@/core/sources/check-url";

/** At most this many sources are fetched per click, in parallel, to stay inside a request's time. */
const MAX_SOURCES_PER_CHECK = 15;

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
  revalidatePath(`/research/${parsed.data.versionId}`);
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
  revalidatePath(`/research/${parsed.data.versionId}`);
}
