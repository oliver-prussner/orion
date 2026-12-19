"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { universeRepository } from "@/core/db/repositories/universe";
import { getDb } from "@/core/db/server";
import { dateInTimeZone } from "@/core/finance";
import { MAX_IDEA_REASON_LENGTH } from "@/core/research/ideas";
import { orionExchange, orionTicker } from "@/core/research/universe";

const SpotInput = z.object({
  cik: z.string().regex(/^\d{1,10}$/),
  reason: z.string().trim().min(1).max(MAX_IDEA_REASON_LENGTH),
  back: z.string().startsWith("/research/discover/market").max(2000),
});

/**
 * Puts a company from the US market scan on the research-next list (issue
 * #203, recommendations step 2): adds its listing if Orion does not have it and
 * records the idea as spotted, with the screen it passed as the reason.
 */
export async function spotFromMarketScanAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  if (!user) redirect("/login");
  const parsed = SpotInput.safeParse({ cik: form.get("cik"), reason: form.get("reason"), back: form.get("back") });
  if (!parsed.success) redirect("/research/discover/market?error=That+company+could+not+be+added.");
  const { cik, reason, back } = parsed.data;
  const withMessage = (key: "spotted" | "error", text: string) => `${back}${back.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(text)}`;

  const db = getDb();
  const company = await universeRepository(db).company(cik);
  const exchange = orionExchange(company?.exchange ?? null);
  if (!company?.ticker || !exchange) redirect(withMessage("error", `${company?.name ?? "That company"} is not listed on NASDAQ or NYSE, so Orion cannot follow it yet.`));
  const ticker = orionTicker(company.ticker);
  const security = await securityMasterRepository(db).ensure(
    { exchangeCode: exchange, ticker, name: company.name, type: "stock", currency: "USD" },
    user.id,
    "US market scan: name and listing from SEC's company list",
  );
  try {
    await ideasRepository(db, user.id).addStep(security.id, {
      stage: "spotted",
      reason,
      source: "US market scan (SEC figures)",
      occurredOn: dateInTimeZone(new Date(), "Australia/Sydney"),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "IdeaStepError") redirect(withMessage("error", `${exchange}:${ticker} is already in the idea pipeline.`));
    throw error;
  }
  redirect(withMessage("spotted", `${exchange}:${ticker}`));
}
