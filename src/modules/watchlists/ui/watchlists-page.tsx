import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { automationsRepository } from "@/core/db/repositories/automations";
import { eventSourceName, eventsRepository } from "@/core/db/repositories/events";
import { journalRepository } from "@/core/db/repositories/journal";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { pricesRepository } from "@/core/db/repositories/prices";
import { researchRepository, type ResearchStatus } from "@/core/db/repositories/research";
import { scoreRunsRepository, type ScoreRun } from "@/core/db/repositories/score-runs";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { buyBelowFromExpected } from "@/core/research/opportunity-cards";
import { sydneyDate, watchlistsRepository, type WatchlistRow, type WatchlistSummary } from "@/core/db/repositories/watchlists";
import { databaseConfigured, getDb } from "@/core/db/server";
import { addDays, plainDate, type Decimal } from "@/core/finance";
import { currentThesisStates } from "@/core/theses/current";
import { watchlistsModule } from "../index";
import { atOrBelowBuyBelow, buyBelowView, orderRows, parseWatchlistSort, splitRoutine, WATCHLIST_EVENTS_DAYS, type WatchlistSort, watchlistEvents, watchlistRows, type BuyBelowView, type WatchlistEventView, type WatchlistRowView } from "../services/watchlist-items";
import { addSearchResultAction, announcementAlertAction, deleteWatchlistAction, removeItemAction } from "./actions";
import { AddItemForm, CreateWatchlistForm, ImportForm, ItemEditForm } from "./forms";
import { requireUserDb } from "@/core/auth/require-user-db";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export function WatchlistsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="mx-auto max-w-6xl px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">{watchlistsModule.label}</h1>
      <p className="mt-2 text-muted">{watchlistsModule.summary}</p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <WatchlistsContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

async function WatchlistsContent({ searchParams }: { searchParams: SearchParams }) {
  // Per-user data: always render at request time, never at build.
  await connection();
  if (!databaseConfigured()) {
    return <Notice>The database is not connected in this environment, so there is nothing to show yet.</Notice>;
  }
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;

  const params = await searchParams;
  const repo = watchlistsRepository(db, user.id);
  const lists = await repo.listWatchlists();
  const selected = lists.find((l) => l.id === first(params.list)) ?? lists[0] ?? null;

  return (
    <div className="mt-8 flex flex-col gap-10">
      {lists.length === 0 ? (
        <Notice>No watchlists yet. Create one, then add the companies you want to follow.</Notice>
      ) : (
        <nav aria-label="Your watchlists">
          <ul className="flex flex-wrap gap-2">
            {lists.map((l) => (
              <li key={l.id}>
                <Link
                  href={`/watchlists?list=${l.id}`}
                  aria-current={l.id === selected?.id ? "page" : undefined}
                  className={`inline-block rounded border px-3 py-1.5 text-sm ${l.id === selected?.id ? "border-foreground font-medium" : "border-border text-muted"}`}
                >
                  {l.name} <span className="text-muted">({l.itemCount})</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {selected && <WatchlistSection list={selected} userId={user.id} query={first(params.q)?.trim() ?? ""} sort={parseWatchlistSort(first(params.sort))} />}

      <div>
        <h2 className="mb-3 text-lg font-semibold">New watchlist</h2>
        <CreateWatchlistForm />
      </div>
    </div>
  );
}

const HEALTH_WORDS = { intact: "thesis intact", watch: "thesis on watch", broken: "thesis broken" } as const;

async function WatchlistSection({ list, userId, query, sort }: { list: WatchlistSummary; userId: string; query: string; sort: WatchlistSort }) {
  const db = getDb();
  const research = researchRepository(db, userId);
  const journal = journalRepository(db, userId);
  const rows = await watchlistRows(
    {
      watchlists: watchlistsRepository(db, userId),
      prices: pricesRepository(db),
      researchStatus: (ids) => research.statusBySecurity(ids, sydneyDate(new Date())),
      theses: async (ids) => {
        const states = await currentThesisStates({ journal, checks: thesisChecksRepository(db, userId) }, ids);
        return new Map([...states].map(([id, { thesis, state }]) => [id, { statement: thesis.statement, versionNumber: thesis.versionNumber, health: state.health }]));
      },
      valuations: (ids) => valuationsRepository(db, userId).latestIntrinsicValues(ids),
    },
    list.id,
  );
  const onList = new Set(rows.map((r) => r.securityId));
  const scores = await scoreRunsRepository(db, userId).latestBySecurity([...onList]);
  // Buy-below price (D-041): the latest valuation's 3-year expected value worked back at the policy's required return plus a margin.
  const [expected, policy] = await Promise.all([valuationsRepository(db, userId).latestExpectedReturns([...onList]), investmentPolicyRepository(db, userId).effective()]);
  const noBuyBelow = new Set(rows.filter((r) => r.valuation && !expected.get(r.securityId)?.expectedYearlyReturn).map((r) => r.securityId));
  const buyBelow = new Map(
    rows.flatMap((r) => {
      const e = expected.get(r.securityId);
      const view = buyBelowView(e ? buyBelowFromExpected(e, policy.requiredReturnPercent) : null, r.lastClose);
      return view ? [[r.securityId, view] as const] : [];
    }),
  );
  const results = query ? (await securityMasterRepository(db).search(query, 10)).filter((s) => !onList.has(s.id)) : [];
  const today = plainDate(sydneyDate(new Date()));
  const found = onList.size > 0 ? await eventsRepository(db, userId).between(addDays(today, -WATCHLIST_EVENTS_DAYS), today, [...onList]) : [];
  const news = watchlistEvents(found, [...onList], (e) => (e.manual ? "Entered by you" : eventSourceName(e.source, e.details)));
  const alerting = (await automationsRepository(db, userId).list()).some((a) => a.kind === "events" && a.watchlistId === list.id && a.enabled);

  return (
    <article aria-labelledby={`watchlist-${list.id}`} className="flex flex-col gap-6">
      <div>
        <h2 id={`watchlist-${list.id}`} className="text-xl font-semibold">
          {list.name}
        </h2>
        {list.description && <p className="text-sm text-muted">{list.description}</p>}
      </div>

      {rows.length > 0 && <ReadyLine tickers={atOrBelowBuyBelow(rows, buyBelow)} />}
      {rows.length > 1 && <SortLinks listId={list.id} sort={sort} />}
      {rows.length === 0 ? (
        <p className="text-sm text-muted">Nothing on this watchlist yet.</p>
      ) : (
        <ItemsTable
          rows={orderRows(rows, sort, new Map([...scores].map(([id, s]) => [id, s.opportunity?.total ?? null])), buyBelow)}
          scores={scores}
          news={news.latestBySecurity}
          buyBelow={buyBelow}
          noBuyBelow={noBuyBelow}
        />
      )}
      {rows.some((r) => r.lastClose === null) && (
        <p className="text-sm text-muted">Prices show as pending until the nightly price sync has loaded them for that security.</p>
      )}

      {rows.length > 0 && <Announcements listId={list.id} events={news.recent} alerting={alerting} />}

      <div>
        <h3 className="mb-2 font-medium">Find a security</h3>
        <form action="/watchlists" className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="list" value={list.id} />
          <label className="flex flex-col gap-1 text-sm">
            Code or name
            <input name="q" type="search" defaultValue={query} maxLength={60} className="rounded border border-border bg-transparent px-2 py-1.5" />
          </label>
          <button type="submit" className="rounded border border-border px-3 py-1.5 text-sm">
            Search
          </button>
        </form>
        {query && <SearchResults listId={list.id} query={query} results={results} />}
      </div>

      <div>
        <h3 className="mb-2 font-medium">Add by code</h3>
        <AddItemForm watchlistId={list.id} />
      </div>

      <div>
        <h3 className="mb-2 font-medium">Import a list</h3>
        <ImportForm watchlistId={list.id} />
      </div>

      <DeleteWatchlist list={list} />
    </article>
  );
}

type LatestScores = Map<string, { quality?: ScoreRun; opportunity?: ScoreRun }>;

/** "Quality 72.0 (B) · Opportunity –" for a watchlist row (D-041). */
function scoreLabel(s: { quality?: ScoreRun; opportunity?: ScoreRun } | undefined): string | null {
  if (!s) return null;
  const one = (name: string, r: ScoreRun | undefined) => (r ? `${name} ${r.total ? r.total.toFixed(1) : "no total"} (${r.grade})` : `${name} –`);
  return `${one("Quality", s.quality)} · ${one("Opportunity", s.opportunity)}`;
}

function AnnouncementList({ events }: { events: readonly WatchlistEventView[] }) {
  return (
    <ul className="flex flex-col gap-1.5 text-sm">
      {events.map((e) => (
        <li key={e.id}>
          <span className="tabular-nums text-muted">{e.occurredOn}</span> <span className="font-medium">{e.tickers.join(", ")}</span>{" "}
          {e.url ? (
            <a href={e.url} className="underline" rel="noreferrer" target="_blank">
              {e.title}
            </a>
          ) : (
            e.title
          )}
          {e.materiality === "material" && <span className="ml-1 font-semibold">(material)</span>}
          <span className="ml-1 text-xs text-muted">{e.source}</span>
        </li>
      ))}
    </ul>
  );
}

function Announcements({ listId, events, alerting }: { listId: string; events: WatchlistEventView[]; alerting: boolean }) {
  const { main, routine } = splitRoutine(events);
  return (
    <section aria-labelledby={`announcements-${listId}`}>
      <h3 id={`announcements-${listId}`} className="mb-2 font-medium">
        Announcements in the last {WATCHLIST_EVENTS_DAYS} days
      </h3>
      {events.length === 0 ? (
        <p className="text-sm text-muted">No announcements or filings stored for these companies in that time.</p>
      ) : (
        <>
          {main.length > 0 ? <AnnouncementList events={main} /> : <p className="text-sm text-muted">Only routine notices in that time.</p>}
          {routine.length > 0 && (
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer text-muted">
                {routine.length} routine {routine.length === 1 ? "notice" : "notices"} (paperwork, share grants, small short positions)
              </summary>
              <div className="mt-2">
                <AnnouncementList events={routine} />
              </div>
            </details>
          )}
        </>
      )}
      {alerting ? (
        <p className="mt-2 text-sm text-muted">
          You get an alert for new announcements on this list. Change it in <Link href="/automations" className="underline">Automations</Link>.
        </p>
      ) : (
        <form action={announcementAlertAction} className="mt-2">
          <input type="hidden" name="watchlistId" value={listId} />
          <button type="submit" className="rounded border border-border px-3 py-1.5 text-sm">
            Alert me about notable announcements
          </button>
        </form>
      )}
    </section>
  );
}

function ItemsTable({ rows, scores, news, buyBelow, noBuyBelow }: { rows: WatchlistRowView[]; scores: LatestScores; news: Map<string, WatchlistEventView>; buyBelow: ReadonlyMap<string, BuyBelowView>; noBuyBelow: ReadonlySet<string> }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Watchlist securities</caption>
        <thead className="text-muted">
          <tr>
            <th className="py-1 pr-3 font-normal">Security</th>
            <th className="py-1 pr-3 text-right font-normal">Last close</th>
            <th className="py-1 pr-3 text-right font-normal">Since added</th>
            <th className="py-1 pr-3 text-right font-normal">Entry / target</th>
            <th className="py-1 pr-3 font-normal">Research and thesis</th>
            <th className="py-1 pr-3 font-normal">Valuation</th>
            <th className="py-1 pr-3 font-normal">Note</th>
            <th className="py-1 font-normal">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.itemId} className="border-t border-border align-top">
              <td className="py-1.5 pr-3">
                <span className="font-medium">{r.ticker}</span> <span className="text-muted">{r.exchangeCode}</span>
                <div className="text-xs text-muted">{r.name}</div>
                <div className="text-xs text-muted">Added {r.addedOn}</div>
                {news.get(r.securityId) && (
                  <div className="max-w-xs text-xs" title={news.get(r.securityId)!.source}>
                    Latest: {news.get(r.securityId)!.occurredOn} {news.get(r.securityId)!.title}
                  </div>
                )}
              </td>
              <td className="py-1.5 pr-3 text-right tabular-nums">
                {r.lastClose ? (
                  <>
                    {r.lastClose.currency} {r.lastClose.close}
                    <div className="text-xs text-muted">{r.lastClose.date}</div>
                  </>
                ) : (
                  <span className="text-muted">Pending</span>
                )}
              </td>
              <td className="py-1.5 pr-3 text-right tabular-nums">
                {r.sinceAdded ? <span title={`From the close on ${r.sinceAdded.fromDate}`}>{percent(r.sinceAdded.fraction)}</span> : <span className="text-muted">–</span>}
              </td>
              <td className="py-1.5 pr-3 text-right tabular-nums">
                {r.entryPrice || r.targetPrice ? (
                  <>
                    {r.entryPrice ?? "–"} / {r.targetPrice ?? "–"}
                    {r.vsEntry && <div className="text-xs text-muted">{percent(r.vsEntry)} vs entry</div>}
                  </>
                ) : (
                  <span className="text-muted">–</span>
                )}
              </td>
              <td className="py-1.5 pr-3">
                <Link href={`/research/security/${r.securityId}`} className="underline">
                  Research
                </Link>
                <div className="text-xs text-muted">{researchLabel(r.research)}</div>
                <div className="text-xs text-muted tabular-nums">{scoreLabel(scores.get(r.securityId)) ?? "Not scored yet"}</div>
                <div className="mt-1 max-w-xs text-xs">
                  {r.thesis ? (
                    <>
                      <span title={`Thesis version ${r.thesis.versionNumber}`}>{r.thesis.statement}</span>
                      {r.thesis.health && <span className={r.thesis.health === "broken" ? "ml-1 font-semibold text-red-600 dark:text-red-400" : "ml-1 text-muted"}>({HEALTH_WORDS[r.thesis.health]})</span>}
                    </>
                  ) : (
                    <span className="text-muted">No thesis yet</span>
                  )}
                </div>
              </td>
              <td className="py-1.5 pr-3">
{r.valuation ? (
                  <>
                    <Link href={`/valuation?version=${r.valuation.versionId}`} className="underline tabular-nums">
                      {r.valuation.currency} {r.valuation.valuePerShare.toFixed(2)}
                    </Link>
                    <div className="text-xs text-muted tabular-nums">
                      {r.valuation.low.toFixed(2)}–{r.valuation.high.toFixed(2)} · v{r.valuation.versionNumber} as of {r.valuation.asOf}
                    </div>
                    <div className="text-xs tabular-nums">
                      {r.marginOfSafety ? `Margin of safety ${percent(r.marginOfSafety)}` : <span className="text-muted">Margin of safety pending a price</span>}
                    </div>
                    <BuyBelowLine view={buyBelow.get(r.securityId)} />
                    {noBuyBelow.has(r.securityId) && <div className="max-w-xs text-xs text-muted">No buy-below price: this valuation gives no expected return, for example because its bear case is below zero.</div>}
                  </>
                ) : (
                  <>
                    <Link href={`/valuation?security=${r.securityId}`} className="underline">
                      Valuation
                    </Link>
                    <div className="text-xs text-muted">No valuation yet</div>
                  </>
                )}
              </td>
              <td className="py-1.5 pr-3">
                {r.note ?? <span className="text-muted">–</span>}
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs text-muted">Edit {r.ticker}</summary>
                  <div className="mt-2">
                    <ItemEditForm id={r.itemId} ticker={r.ticker} note={r.note} entryPrice={r.entryPrice} targetPrice={r.targetPrice} />
                  </div>
                </details>
              </td>
              <td className="py-1.5">
                <form action={removeItemAction}>
                  <input type="hidden" name="id" value={r.itemId} />
                  <button type="submit" className="text-xs text-muted underline hover:text-red-600 dark:text-red-400" aria-label={`Remove ${r.ticker}`}>
                    Remove
                  </button>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function researchLabel(status: ResearchStatus | null): string {
  switch (status?.status) {
    case "draft":
      return "Draft";
    case "published":
      return `Published ${sydneyDate(status.publishedAt)}`;
    case "review_due":
      return `Review due ${status.reviewDueOn}`;
    default:
      return "None yet";
  }
}

function SearchResults({ listId, query, results }: { listId: string; query: string; results: Awaited<ReturnType<ReturnType<typeof securityMasterRepository>["search"]>> }) {
  if (results.length === 0) {
    return (
      <p className="mt-2 text-sm text-muted">
        Nothing in Orion matches &ldquo;{query}&rdquo;. Add it by its ASX code below with the company name.
      </p>
    );
  }
  return (
    <ul aria-label="Search results" className="mt-2 flex flex-col gap-1 text-sm">
      {results.map((s) => (
        <li key={s.id} className="flex items-center gap-3">
          <span>
            <span className="font-medium">{s.ticker}</span> <span className="text-muted">{s.exchangeCode}</span> {s.name}
          </span>
          <form action={addSearchResultAction}>
            <input type="hidden" name="watchlistId" value={listId} />
            <input type="hidden" name="securityId" value={s.id} />
            <button type="submit" className="text-xs underline" aria-label={`Add ${s.ticker}`}>
              Add
            </button>
          </form>
        </li>
      ))}
    </ul>
  );
}

function DeleteWatchlist({ list }: { list: WatchlistRow }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted">Delete this watchlist</summary>
      <form action={deleteWatchlistAction} className="mt-2 flex flex-wrap items-center gap-3">
        <input type="hidden" name="id" value={list.id} />
        <label className="flex items-center gap-2">
          <input type="checkbox" name="confirm" value="yes" required /> Yes, delete {list.name} and its securities (your holdings are not affected)
        </label>
        <button type="submit" className="rounded border border-border px-3 py-1.5 text-red-600 dark:text-red-400">
          Delete watchlist
        </button>
      </form>
    </details>
  );
}

function percent(fraction: Decimal): string {
  const value = fraction.times(100).toFixed(2);
  return `${fraction.isPositive() && !fraction.isZero() ? "+" : ""}${value}%`;
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="mt-8 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted">{children}</p>;
}

const BUY_BELOW_STATUS = { at_or_below: "at or below: a price to act at", above: "above: wait", no_price: "no price to compare yet" } as const;

function BuyBelowLine({ view }: { view: BuyBelowView | undefined }) {
  if (!view) return null;
  return (
    <div className={`text-xs tabular-nums ${view.status === "at_or_below" ? "font-medium" : ""}`}>
      Buy below {view.currency} {view.price.toFixed(2)} · {view.gap === null ? BUY_BELOW_STATUS[view.status] : `now ${percent(view.gap)} ${BUY_BELOW_STATUS[view.status]}`}
    </div>
  );
}

const SORT_LABELS: Record<WatchlistSort, string> = { added: "As added", opportunity: "Opportunity score", "buy-below": "Closest to buy-below" };

function SortLinks({ listId, sort }: { listId: string; sort: WatchlistSort }) {
  return (
    <nav aria-label="Sort the watchlist" className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted">Sort:</span>
      {(Object.keys(SORT_LABELS) as WatchlistSort[]).map((s) => (
        <Link
          key={s}
          href={`/watchlists?list=${listId}${s === "added" ? "" : `&sort=${s}`}`}
          aria-current={s === sort ? "true" : undefined}
          className={`rounded border px-2 py-0.5 ${s === sort ? "border-foreground font-medium" : "border-border text-muted"}`}
        >
          {SORT_LABELS[s]}
        </Link>
      ))}
    </nav>
  );
}

function ReadyLine({ tickers }: { tickers: string[] }) {
  if (tickers.length === 0) return null;
  return (
    <p className="text-sm">
      <strong>
        {tickers.length === 1 ? "1 company is" : `${tickers.length} companies are`} at or below the buy-below price:
      </strong>{" "}
      {tickers.join(", ")}. A price to act at is not a reason on its own: check the thesis and the bear case first.
    </p>
  );
}
