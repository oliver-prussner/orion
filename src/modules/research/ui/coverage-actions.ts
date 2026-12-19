"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { COVERAGE_TIERS, coverageRepository, type CoverageTier } from "@/core/db/repositories/coverage";
import { getDb } from "@/core/db/server";

const Form = z.object({ securityId: z.uuid(), tier: z.union([z.enum(COVERAGE_TIERS as [CoverageTier, ...CoverageTier[]]), z.literal("auto")]) });

/** Pins a coverage tier by hand (issue #253), or "auto" to go back to the worked-out tier. */
export async function setCoverageTierAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const parsed = Form.safeParse({ securityId: form.get("securityId"), tier: form.get("tier") });
  if (!user || !parsed.success) return;
  await coverageRepository(getDb(), user.id).pin(parsed.data.securityId, parsed.data.tier === "auto" ? null : parsed.data.tier);
  revalidatePath(`/research/security/${parsed.data.securityId}`);
}
