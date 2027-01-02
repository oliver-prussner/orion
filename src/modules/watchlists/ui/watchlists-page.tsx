import { searchKeys } from "@/lib/ui/code-keys";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { shownScore } from "@/core/research/opportunity-ranking";
import { automationsRepository } from "@/core/db/repositories/automations";
import { eventOrigin, eventsRepository, typedIn } from "@/core/db/repositories/events";
import { journalRepository } from "@/core/db/repositories/journal";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { pricesRepository } from "@/core/db/repositories/prices";
import { researchRepository } from "@/core/db/repositories/research";
import { scoreRunsRepository, type ScoreRun } from "@/core/db/repositories/score-runs";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { buyBelowFromExpected } from "@/core/research/opportunity-cards";
import { verdictTitle } from "@/core/research/opportunity-words";
import { companyHref } from "@/lib/company-links";
import { shortDate } from "@/lib/ui/dates";
import { CompanyGlide } from "@/lib/ui/company-glide";
import { Empty, Fold, Halves, List, PageTitle, PriceScale, Section } from "@/lib/ui/kit";
import { sydneyDate, watchlistsRepository, type WatchlistRow, type WatchlistSummary } from "@/core/db/repositories/watchlists";
import { databaseConfigured, getDb } from "@/core/db/server";
import { addDays, plainDate, priceScale, priceText, SERIOUS_RED_FLAGS, signedPercent, toDecimal } from "@/core/finance";
import { currentThesisStates } from "@/core/theses/current";
import { buyBelowView, groupByBuyPrice, orderRows, parseWatchlistSort, splitRoutine, toBuyPrice, WATCHLIST_EVENTS_DAYS, WATCHLIST_SORTS, type WatchlistSort, watchlistEvents, watchlistRows, type BuyBelowView, type WatchlistEventView, type WatchlistRowView } from "../services/watchlist-items";
import { addSearchResultAction, announcementAlertAction, deleteWatchlistAction, removeItemAction } from "./actions";
import { AddItemForm, CreateWatchlistForm, ImportForm, ItemEditForm } from "./forms";
import { requireUserDb } from "@/core/auth/require-user-db";
import { LoadingScreen } from "@/lib/ui/loading-screen";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export function WatchlistsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="page group">
      {/* With no watchlist yet there is nothing to add to: making one is the only step. */}
      <PageTitle title="Watchlist" action={<a href="#add-company" className="btn-primary group-has-[#first-watchlist]:hidden">Add</a>}>
        Companies you follow, closest to your buy price first.
      </PageTitle>
      <Suspense fallback={<LoadingScreen parts={["pills", 8]} className="mt-5 flex flex-col gap-6" />}>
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
    <div className="mt-5 flex flex-col gap-6">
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
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-[0.9375rem] ${l.id === selected?.id ? "bg-foreground font-semibold text-background" : "card text-foreground"}`}
                >
                  {l.name} <span className="opacity-75">{l.itemCount}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {selected && <WatchlistSection list={selected} userId={user.id} query={first(params.q)?.trim() ?? ""} sort={parseWatchlistSort(first(params.sort))} />}

      {lists.length === 0 ? (
        <div id="first-watchlist" className="card p-4">
          <CreateWatchlistForm first />
        </div>
      ) : (
        <Fold summary="Make another watchlist">
          <CreateWatchlistForm />
        </Fold>
      )}
    </div>
  );
}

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
  const today = plainDate(sydneyDate(new Date()));
  // Buy-below price (D-041): the latest valuation's 3-year expected value worked back at the policy's required return plus a margin.
  const [scores, expected, policy, matches, found, automations] = await Promise.all([
    scoreRunsRepository(db, userId).latestBySecurity([...onList]),
    valuationsRepository(db, userId).latestExpectedReturns([...onList]),
    investmentPolicyRepository(db, userId).effective(),
    query ? securityMasterRepository(db).search(query, 10) : [],
    onList.size > 0 ? eventsRepository(db, userId).between(addDays(today, -WATCHLIST_EVENTS_DAYS), today, [...onList]) : [],
    automationsRepository(db, userId).list(),
  ]);
  const noBuyBelow = new Set(rows.filter((r) => r.valuation && !expected.get(r.securityId)?.expectedYearlyReturn).map((r) => r.securityId));
  const buyBelow = new Map(
    rows.flatMap((r) => {
      const e = expected.get(r.securityId);
      const view = buyBelowView(e ? buyBelowFromExpected(e, policy.requiredReturnPercent) : null, r.lastClose);
      return view ? [[r.securityId, view] as const] : [];
    }),
  );
  const results = matches.filter((s) => !onList.has(s.id));
  const { recent: news } = watchlistEvents(found, [...onList], (e) => (typedIn(e) ? "Entered by you" : eventOrigin(e)));
  const alerting = automations.some((a) => a.kind === "events" && a.watchlistId === list.id && a.enabled);

  const ordered = orderRows(rows, sort, new Map([...scores].map(([id, s]) => [id, shownScore(s.opportunity)])), buyBelow);
  const groups = groupByBuyPrice(ordered, buyBelow);
  const items = (group: readonly WatchlistRowView[]) => group.map((r) => <Company key={r.itemId} r={r} buyBelow={buyBelow.get(r.securityId)} unclear={noBuyBelow.has(r.securityId)} score={scores.get(r.securityId)?.opportunity} />);

  return (
    <article aria-label={list.name} className="flex flex-col gap-6">
      {list.description && <p className="text-[0.9375rem] text-muted">{list.description}</p>}
      {rows.length === 0 && <Empty>Nothing on this watchlist yet. Add a company below and Orion checks its price and news every day.</Empty>}
      <Halves flush>
      <>
      {rows.length > 1 && <SortLinks listId={list.id} sort={sort} />}

      {sort !== "buy-below" && rows.length > 0 && <List label="Companies">{items(ordered)}</List>}
      {sort === "buy-below" && (
        <>
          {groups.ready.length > 0 && (
            <Section title="At your buy price">
              <List label="At your buy price">{items(groups.ready)}</List>
              <p className="mt-2 px-1 text-sm text-muted">A good price is not a reason on its own. Check your reasons and the case against first.</p>
            </Section>
          )}
          {groups.waiting.length > 0 && (
            <Section title="Closest to your buy price">
              <List label="Closest to your buy price">{items(groups.waiting)}</List>
            </Section>
          )}
          {groups.none.length > 0 && (
            <Section title="No buy price yet">
              <List label="No buy price yet">{items(groups.none)}</List>
            </Section>
          )}
          {groups.funds.length > 0 && (
            <Section title="Funds">
              <List label="Funds">{items(groups.funds)}</List>
            </Section>
          )}
        </>
      )}

      </>
      <>
      {rows.length > 0 && <Announcements listId={list.id} events={news} alerting={alerting} />}

      <Section title="Add a company" id="add-company">
        <div className="card p-4">
          <form action="/watchlists" className="flex items-end gap-3">
            <input type="hidden" name="list" value={list.id} />
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
              Code or name
              <input name="q" {...searchKeys} type="search" defaultValue={query} maxLength={60} placeholder="e.g. BHP" className="w-full rounded border border-border bg-transparent px-2 py-1.5" />
            </label>
            <button type="submit" className="rounded border border-border px-3 py-1.5 text-sm">
              Search
            </button>
          </form>
          {query && <SearchResults listId={list.id} query={query} results={results} />}
        </div>
      </Section>

      <div className="flex flex-col gap-3">
        <Fold summary="Add one Orion doesn't know">
          <AddItemForm watchlistId={list.id} />
        </Fold>
        <Fold summary="Import a list">
          <ImportForm watchlistId={list.id} />
        </Fold>
        {rows.length > 0 && (
          <Fold summary="Change or remove companies">
            <ul aria-label="Change or remove" className="divide-y divide-border">
              {rows.map((r) => (
                <li key={r.itemId} className="flex flex-col gap-3 py-3" aria-label={r.ticker}>
                  <p>
                    <span className="font-semibold">{r.ticker}</span> <span className="text-sm text-muted">Added {shortDate(r.addedOn, today)}</span>
                  </p>
                  <ItemEditForm id={r.itemId} ticker={r.ticker} note={r.note} entryPrice={r.entryPrice} targetPrice={r.targetPrice} />
                  <form action={removeItemAction}>
                    <input type="hidden" name="id" value={r.itemId} />
                    <button type="submit" className="tap text-sm text-muted underline hover:text-negative">
                      Remove <span className="sr-only">{r.ticker} </span>from this list
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </Fold>
        )}
        <DeleteWatchlist list={list} />
      </div>
      </>
      </Halves>
    </article>
  );
}

/** One company: its price, what the price has to do to reach the buy price, and a small scale. */
function Company({ r, buyBelow, unclear, score }: { r: WatchlistRowView; buyBelow: BuyBelowView | undefined; unclear: boolean; score: ScoreRun | undefined }) {
  const close = r.lastClose && { price: toDecimal(r.lastClose.close), currency: r.lastClose.currency };
  const v = r.valuation;
  const marks = close && v && v.currency === close.currency ? priceScale(close.price, { low: v.low, base: v.valuePerShare, high: v.high }, buyBelow?.price ?? null) : null;
  const facts = [
    buyBelow ? `Buy below ${priceText(buyBelow.price, buyBelow.currency)}` : v ? (unclear ? "Valued, but with no clear buy price" : "Valued") : r.isFund ? "Fund" : "Not valued yet",
    score?.total && `score ${shownScore(score)!.toFixed(0)}`,
  ].filter(Boolean);
  // The price alone can look right while something else holds the company back.
  const verdict = score?.verdict && score.verdict.action !== "buy_candidate" && (buyBelow?.status === "at_or_below" || score.verdict.reasons.includes(SERIOUS_RED_FLAGS)) ? verdictTitle(score.verdict) : null;
  const health = r.thesis?.health;
  return (
    <li>
      <Link href={companyHref(r.securityId)} className="-mx-2 block rounded-lg px-2 py-3 text-[0.9375rem] leading-snug hover:bg-surface/60">
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="block font-semibold">
              <CompanyGlide id={r.securityId} part="name" text={r.name} />
            </span>
            <span className="mt-0.5 block text-[0.84375rem] text-muted">
              {r.ticker} · {facts.join(" · ")}
            </span>
          </span>
          <span className="max-w-[9.5rem] shrink-0 text-right tabular-nums">
            <span className="block font-semibold">{close ? <CompanyGlide id={r.securityId} part="price" text={priceText(close.price, close.currency)} className="figure" /> : "No price yet"}</span>
            <span className={`mt-0.5 block text-[0.84375rem] ${buyBelow?.status === "at_or_below" ? "font-semibold text-positive" : "text-muted"}`}>
              {buyBelow ? toBuyPrice(buyBelow, close?.currency ?? null) : r.sinceAdded ? `${signedPercent(r.sinceAdded.fraction)} since added` : ""}
            </span>
          </span>
        </span>
        {marks && (
          <span className="mt-3 mb-1 block">
            <PriceScale marks={marks} small />
          </span>
        )}
        {verdict && <span className="mt-1.5 block text-[0.84375rem] text-foreground">{verdict}</span>}
        {health === "broken" && <span className="mt-1.5 block text-[0.84375rem] font-semibold text-negative">One of your reasons has stopped being true</span>}
        {health === "watch" && <span className="mt-1.5 block text-[0.84375rem] font-semibold text-foreground">One of your reasons needs watching</span>}
        {r.note && <span className="mt-1.5 block text-[0.84375rem] text-muted">{r.note}</span>}
        {(r.entryPrice || r.targetPrice) && (
          <span className="mt-1 block text-[0.84375rem] text-muted tabular-nums">
            {[r.entryPrice && `Your entry ${ownPrice(r.entryPrice, r.priceCurrency)}`, r.targetPrice && `${r.entryPrice ? "" : "Your "}target ${ownPrice(r.targetPrice, r.priceCurrency)}`].filter(Boolean).join(", ")}
          </span>
        )}
      </Link>
    </li>
  );
}

/** A price ollie typed, with its currency; a penny stock keeps its extra places. */
function ownPrice(price: string, currency: string | null): string {
  if (!currency) return price;
  return toDecimal(price).decimalPlaces() > 2 ? `${currency} ${price}` : priceText(toDecimal(price), currency);
}

function AnnouncementList({ events }: { events: readonly WatchlistEventView[] }) {
  return (
    <ul className="divide-y divide-border text-[0.9375rem]">
      {events.map((e) => (
        <li key={e.id} className="py-3 leading-snug">
          <span className="block text-[0.84375rem] text-muted">
            <span className="font-semibold text-foreground">{e.tickers.join(", ")}</span> · {shortDate(e.occurredOn)} · {e.source}
            {e.materiality === "material" && <span className="font-semibold text-foreground"> · Important</span>}
          </span>
          {e.url ? (
            <a href={e.url} className="underline" rel="noreferrer" target="_blank">
              {e.title}
            </a>
          ) : (
            e.title
          )}
        </li>
      ))}
    </ul>
  );
}

function Announcements({ listId, events, alerting }: { listId: string; events: WatchlistEventView[]; alerting: boolean }) {
  const { main, routine } = splitRoutine(events);
  return (
    <Section title="News in the last month">
      {events.length === 0 ? (
        <p className="text-sm text-muted">No announcements or filings stored for these companies in that time.</p>
      ) : (
        <>
          {main.length > 0 ? <div className="card px-4 py-1"><AnnouncementList events={main} /></div> : <p className="text-sm text-muted">Only routine notices in that time.</p>}
          {routine.length > 0 && (
            <details className="mt-3 text-sm">
              <summary className="flex min-h-11 cursor-pointer items-center text-muted">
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
    </Section>
  );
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
    <ul aria-label="Search results" className="mt-2 divide-y divide-border text-sm">
      {results.map((s) => (
        <li key={s.id} className="flex items-center justify-between gap-3">
          <span>
            <span className="font-medium">{s.ticker}</span> <span className="text-muted">{s.exchangeCode}</span> {s.name}
          </span>
          <form action={addSearchResultAction}>
            <input type="hidden" name="watchlistId" value={listId} />
            <input type="hidden" name="securityId" value={s.id} />
            <button type="submit" className="min-h-11 px-3 font-semibold text-accent" aria-label={`Add ${s.ticker}`}>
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
    <Fold summary="Delete this watchlist">
      <form action={deleteWatchlistAction} className="mt-2 flex flex-wrap items-center gap-3">
        <input type="hidden" name="id" value={list.id} />
        <label className="flex items-center gap-2">
          <input type="checkbox" name="confirm" value="yes" required /> Yes, delete {list.name} and its securities (your holdings are not affected)
        </label>
        <button type="submit" className="rounded border border-border px-3 py-1.5 text-negative">
          Delete watchlist
        </button>
      </form>
    </Fold>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="card px-4 py-3 text-sm text-muted">{children}</p>;
}

const SORT_LABELS: Record<WatchlistSort, string> = { "buy-below": "Buy price", opportunity: "Score", added: "Date added" };

function SortLinks({ listId, sort }: { listId: string; sort: WatchlistSort }) {
  return (
    <nav aria-label="Sort the watchlist" className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted">Order by</span>
      {WATCHLIST_SORTS.map((s) => (
        <Link
          key={s}
          href={`/watchlists?list=${listId}${s === "buy-below" ? "" : `&sort=${s}`}`}
          aria-current={s === sort ? "true" : undefined}
          className={`tap inline-flex min-h-8 items-center px-1.5 ${s === sort ? "font-semibold text-foreground underline underline-offset-4" : "text-accent"}`}
        >
          {SORT_LABELS[s]}
        </Link>
      ))}
    </nav>
  );
}
