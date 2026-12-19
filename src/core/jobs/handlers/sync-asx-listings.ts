import type { SecurityMasterRepository } from "@/core/db/repositories/securities";
import type { SharedSectorsRepository } from "@/core/db/repositories/sectors";
import { dateInTimeZone } from "@/core/finance";
import { gicsSectorForIndustryGroup, type AsxListedCompanies, type ProviderResult } from "@/core/marketdata";
import type { JobHandler } from "../runner";

export const SYNC_ASX_LISTINGS_JOB = "sync-asx-listings";

/** The source recorded on a sector taken from ASX's list, at most 100 characters. */
export function asxSectorSource(industryGroup: string): string {
  return `ASX GICS industry group (${industryGroup})`.slice(0, 100);
}

/**
 * Daily job (issues #203, #257): every company on ASX's free listed-companies
 * list is in the security master, so discovery can screen the whole ASX, and
 * each gets the shared GICS sector of its industry group. Listings Orion
 * already has keep their names; nothing is delisted from this list alone (a
 * missing code may be a rename or a suspension). A user's own sector wins over
 * the shared one. The list is read once a day at most (raw store).
 */
export function syncAsxListingsHandler(deps: {
  fetchList: () => Promise<ProviderResult<AsxListedCompanies>>;
  securities: Pick<SecurityMasterRepository, "addListings">;
  shared: Pick<SharedSectorsRepository, "setMany">;
  now?: () => Date;
}): JobHandler {
  return async (ctx) => {
    const today = dateInTimeZone(deps.now?.() ?? new Date(), "Australia/Sydney");
    return ctx.step("listings", async () => {
      const list = (await deps.fetchList()).data;
      const { added, ids } = await deps.securities.addListings(
        "ASX",
        "AUD",
        list.companies.map((c) => ({ ticker: c.code, name: c.name })),
      );
      const sectors = list.companies.flatMap((c) => {
        const sector = gicsSectorForIndustryGroup(c.industryGroup);
        const securityId = ids.get(c.code);
        return sector && securityId ? [{ securityId, sector, source: asxSectorSource(c.industryGroup) }] : [];
      });
      const sectorsChanged = await deps.shared.setMany(sectors, today);
      return { listed: list.companies.length, added, withSector: sectors.length, sectorsChanged, title: list.title };
    });
  };
}
