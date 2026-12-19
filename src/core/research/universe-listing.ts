import type { SecurityMasterRepository, SecurityRow } from "@/core/db/repositories/securities";
import type { UniverseCompany } from "@/core/db/repositories/universe";
import { orionExchange, orionTicker } from "./universe";

/** Where a universe company trades in Orion's terms; null when Orion cannot follow it (OTC, no ticker). */
export function universeListing(company: UniverseCompany): { exchangeCode: "NASDAQ" | "NYSE"; ticker: string } | null {
  const exchangeCode = orionExchange(company.exchange);
  if (!company.ticker || !exchangeCode) return null;
  return { exchangeCode, ticker: orionTicker(company.ticker) };
}

/**
 * Adds a US universe company (D-047) to the security master, or finds it, so
 * it can enter the idea pipeline. Shared by the market scan's "Add to ideas"
 * and the discovery job. Null when it is not listed on NASDAQ or NYSE.
 */
export async function ensureUniverseSecurity(
  securities: Pick<SecurityMasterRepository, "ensure">,
  company: UniverseCompany,
  causedByUserId: string,
  context: string,
): Promise<SecurityRow | null> {
  const listing = universeListing(company);
  if (!listing) return null;
  return securities.ensure({ ...listing, name: company.name, type: "stock", currency: "USD" }, causedByUserId, context);
}
