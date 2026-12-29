import type { SecurityMasterRepository } from "@/core/db/repositories/securities";
import { dateInTimeZone, plainDate } from "@/core/finance";
import type { EodhdListing, ProviderResult } from "@/core/marketdata";
import { notACompany } from "@/core/research/not-a-company";
import type { JobHandler } from "../runner";

export const SYNC_ASX_LISTINGS_JOB = "sync-asx-listings";

/** True for a Saturday. */
export function isSaturday(day: string): boolean {
  const [year, month, d] = plainDate(day).split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, d)).getUTCDay() === 6;
}

/**
 * Weekly job (issues #203, #257): every company listed on the ASX is in the
 * security master, so discovery can screen the whole ASX. The list comes from
 * EODHD's exchange symbol list (on Saturdays, 1 of the 5 daily calls the price
 * sync leaves free; Sundays go to dividends and splits), not from asx.com.au, whose terms
 * forbid automated downloads (docs/data-licences.md). Only shares are added,
 * and not loan pools, funds or temporary lines the list files as shares (D-063);
 * listings Orion already has keep their names, and nothing is delisted from
 * this list alone (a missing code may be a rename or a suspension).
 * Every day it also tidies names that a source gave in capitals only.
 */
export function syncAsxListingsHandler(deps: {
  fetchList: () => Promise<ProviderResult<EodhdListing[]>>;
  securities: Pick<SecurityMasterRepository, "addListings" | "tidyNames">;
  now?: () => Date;
  /** Run on any day (tests and hand-run checks); otherwise Saturdays only. */
  anyDay?: boolean;
}): JobHandler {
  return async (ctx) => {
    const day = dateInTimeZone(deps.now?.() ?? new Date(), "Australia/Sydney");
    const tidied = await ctx.step(`names-${day}`, () => deps.securities.tidyNames());
    if (!deps.anyDay && !isSaturday(day)) return { day, tidied, skipped: "Runs on Saturdays: one provider call a week is enough for new listings." };
    return ctx.step(`listings-${day}`, async () => {
      const shares = (await deps.fetchList()).data.filter((l) => l.type === "stock" && notACompany(l.name) === null);
      const { added } = await deps.securities.addListings(
        "ASX",
        "AUD",
        shares.map((l) => ({ ticker: l.code, name: l.name })),
      );
      return { day, tidied, listed: shares.length, added };
    });
  };
}
