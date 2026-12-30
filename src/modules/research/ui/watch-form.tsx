import type { Db } from "@/core/db/client";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { isFollowedExchange, PRICED_ABROAD } from "@/core/marketdata/exchanges";
import { Section } from "@/lib/ui/kit";
import { ResultForm } from "@/lib/ui/result-form";
import { watchCompanyAction } from "./watch-actions";

/** Puts a company ollie neither owns nor watches on a watchlist, from its own page. */
export async function WatchCompany({ db, userId, securityId }: { db: Db; userId: string; securityId: string }) {
  const [lists, found] = await Promise.all([watchlistsRepository(db, userId).listWatchlists(), securityMasterRepository(db).findByIdsWithExchange([securityId])]);
  const exchange = found.get(securityId)?.exchangeCode;
  return (
    <Section title="Not on your watchlist" id="watch">
      <div className="card p-4">
        <p className="mb-3 text-[0.9375rem] text-muted">{exchange && !isFollowedExchange(exchange) ? PRICED_ABROAD.includes(exchange) ? `Add it and Orion checks its price. It does not follow the news of ${exchange} companies.` : `Orion collects no news or prices for ${exchange} companies, so a watchlist only keeps it in sight.` : "Add it and Orion checks its news and price every day."}</p>
        <ResultForm action={watchCompanyAction} label="Add to a watchlist" button="Add to watchlist">
          <input type="hidden" name="securityId" value={securityId} />
          {lists.length === 1 && <input type="hidden" name="watchlistId" value={lists[0]!.id} />}
          {lists.length > 1 && (
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Which list
              <select name="watchlistId" className="min-h-11 rounded border border-border bg-transparent px-3 text-base">
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </ResultForm>
      </div>
    </Section>
  );
}
