"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { getDb } from "@/core/db/server";

const CURRENCY = { ASX: "AUD", NASDAQ: "USD", NYSE: "USD" } as const;

const AddSecurityInput = z.object({
  exchange: z.enum(["ASX", "NASDAQ", "NYSE"], "Pick the exchange."),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9.\-]{0,9}$/, "Enter the ticker, e.g. WA1 or BRK.B."),
  name: z.string().trim().min(1, "Enter the company name.").max(200, "Use at most 200 characters."),
  type: z.enum(["stock", "etf"], "Pick shares or ETF."),
});

/**
 * Adds a listing Orion has not seen (issue #23) and opens its page. No free
 * provider lists ASX companies, so the name is what ollie typed, recorded as
 * such in the audit entry. An existing listing is reused, not duplicated.
 */
export async function addSecurityAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  if (!user) redirect("/login");
  const parsed = AddSecurityInput.safeParse({ exchange: form.get("exchange"), code: form.get("code"), name: form.get("name"), type: form.get("type") });
  if (!parsed.success) {
    const params = new URLSearchParams({ q: String(form.get("code") ?? ""), error: parsed.error.issues[0]?.message ?? "Check the details." });
    redirect(`/research/search?${params}`);
  }
  const { exchange, code, name, type } = parsed.data;
  const security = await securityMasterRepository(getDb()).ensure(
    { exchangeCode: exchange, ticker: code, name, type, currency: CURRENCY[exchange] },
    user.id,
    "security search: name typed by the user",
  );
  redirect(`/research/security/${security.id}`);
}
