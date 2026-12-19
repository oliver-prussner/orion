"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createSupabaseServerClient } from "@/core/auth/server";
import { connectorRepository } from "@/core/db/repositories/connector";
import { requireUserDb } from "@/core/auth/require-user-db";

const Decision = z.object({
  authorizationId: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),
  decision: z.enum(["approve", "deny"]),
  clientName: z.string().max(200).nullable(),
});

/**
 * Approves or denies a connector sign-in (D-031). Supabase records the consent
 * and returns the client's redirect address, carrying a code or an error.
 */
export async function consentAction(form: FormData): Promise<void> {
  const ctx = await requireUserDb();
  if (!ctx.ok) redirect("/login");
  const { db, user } = ctx;
  const parsed = Decision.safeParse({ authorizationId: form.get("authorizationId"), decision: form.get("decision"), clientName: form.get("clientName") });
  if (!parsed.success) redirect("/oauth/consent?error=invalid");
  const supabase = await createSupabaseServerClient();
  const { authorizationId, decision } = parsed.data;
  const result =
    decision === "approve"
      ? await supabase.auth.oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true })
      : await supabase.auth.oauth.denyAuthorization(authorizationId, { skipBrowserRedirect: true });
  if (result.error || !result.data?.redirect_url) {
    console.error("Connector consent failed:", result.error?.message);
    redirect("/oauth/consent?error=failed");
  }
  await connectorRepository(db, user.id).recordConsent({ authorizationId, approved: decision === "approve", clientName: parsed.data.clientName });
  redirect(result.data.redirect_url);
}
