import type { Db } from "@/core/db/client";
import { followedSecurityIds, watchlistsRepository } from "@/core/db/repositories/watchlists";
import { Section } from "@/lib/ui/kit";
import { ResultForm } from "@/lib/ui/result-form";
import { watchCompanyAction } from "./watch-actions";

/** Puts a company ollie neither owns nor watches on a watchlist, from its own page. */
export async function WatchCompany({ db, userId, securityId }: { db: Db; userId: string; securityId: string }) {
  const [followed, lists] = await Promise.all([followedSecurityIds(db, userId), watchlistsRepository(db, userId).listWatchlists()]);
  if (followed.has(securityId)) return null;
  return (
    <Section title="Not on your watchlist" id="watch">
      <div className="card p-4">
        <p className="mb-3 text-[0.9375rem] text-muted">Add it and Orion checks its news and price every day.</p>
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
