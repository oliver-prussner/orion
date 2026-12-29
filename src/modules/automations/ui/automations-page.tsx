import { connection } from "next/server";
import { Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { automationsToday } from "@/core/automations";
import { automationsRepository, type AutomationRow } from "@/core/db/repositories/automations";
import { catalystsRepository } from "@/core/db/repositories/catalysts";
import { eventsRepository } from "@/core/db/repositories/events";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { pushSubscriptionsRepository } from "@/core/db/repositories/push-subscriptions";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { followedSecurityIds, watchlistsRepository } from "@/core/db/repositories/watchlists";
import { withoutRepeats } from "@/core/events/routine";
import { addDays } from "@/core/finance";
import { vapidConfigFromEnv } from "@/core/notifications/push";
import { Empty, PageTitle, TabBar } from "@/lib/ui/kit";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { AlertsPart } from "./alerts-part";
import { DatesPart } from "./dates-part";
import { NewsPart } from "./news-part";
import { WatchingPart } from "./watching-part";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
type Db = Extract<Awaited<ReturnType<typeof requireUserDb>>, { ok: true }>["db"];

const PARTS = [
  { id: "alerts", label: "Alerts" },
  { id: "watching", label: "Watching" },
  { id: "news", label: "News" },
  { id: "dates", label: "Dates" },
] as const;
type Part = (typeof PARTS)[number]["id"];

/** Alerts: what Orion found, what it watches for, the news behind it and the dates ahead, one part at a time. */
export function AutomationsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="page">
      <PageTitle title="Alerts" back={{ href: "/more", label: "More" }} />
      <Suspense fallback={<LoadingScreen parts={[3, 4]} />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function Content({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) {
    return (
      <div className="mt-6">
        <Empty>{ctx.message}</Empty>
      </div>
    );
  }
  const params = await searchParams;
  const selected = typeof params.automation === "string" ? params.automation : null;
  // Links made before the screen had parts opened a rule's history without saying which part.
  const part: Part = PARTS.find((p) => p.id === params.show)?.id ?? (selected ? "watching" : "alerts");
  const userId = ctx.user.id;
  return (
    <>
      <div className="mt-3">
        <TabBar label="Parts of Alerts" tabs={PARTS.map((p) => ({ href: p.id === "alerts" ? "/automations" : `/automations?show=${p.id}`, label: p.label, current: p.id === part }))} />
      </div>
      <div className="mt-6">
        {part === "alerts" && <Alerts db={ctx.db} userId={userId} />}
        {part === "watching" && <Watching db={ctx.db} userId={userId} selectedId={selected} />}
        {part === "news" && <News db={ctx.db} userId={userId} />}
        {part === "dates" && <Dates db={ctx.db} userId={userId} />}
      </div>
    </>
  );
}

async function tickersOf(db: Db, ids: readonly (string | null)[]) {
  const known = [...new Set(ids.filter((x): x is string => x !== null))];
  return new Map([...(await securityMasterRepository(db).findByIds(known))].map(([id, s]) => [id, s.ticker]));
}

async function Alerts({ db, userId }: { db: Db; userId: string }) {
  const openedAt = new Date();
  const alerts = await automationsRepository(db, userId).alertsForScreen({ unread: 100, read: 50 });
  return <AlertsPart {...alerts} openedAt={openedAt} tickers={await tickersOf(db, [...alerts.unread, ...alerts.read].map((a) => a.securityId))} />;
}

async function Watching({ db, userId, selectedId }: { db: Db; userId: string; selectedId: string | null }) {
  const repo = automationsRepository(db, userId);
  const [list, latest, watchlists, accounts, devices] = await Promise.all([
    repo.list(),
    repo.latestRuns(),
    watchlistsRepository(db, userId).listWatchlists(),
    portfolioRepository(db, userId).listAccounts(),
    pushSubscriptionsRepository(db, userId).list(),
  ]);
  const selected = list.find((a) => a.id === selectedId) ?? null;
  const [tickers, runs] = await Promise.all([tickersOf(db, list.map((a) => a.securityId)), selected ? repo.listRuns(selected.id, 30) : []]);
  const nameOf = (rows: readonly { id: string; name: string }[], id: string) => rows.find((r) => r.id === id)?.name ?? "deleted";
  const targetOf = (a: AutomationRow) => {
    if (a.securityId) return tickers.get(a.securityId) ?? "One company";
    if (a.watchlistId) return `Watchlist: ${nameOf(watchlists, a.watchlistId)}`;
    if (a.accountId) return `Account: ${nameOf(accounts, a.accountId)}`;
    return a.kind === "portfolio_summary" ? "No account set" : "Everything you follow";
  };
  return (
    <WatchingPart
      automations={list}
      latest={latest}
      targetOf={targetOf}
      selected={selected && { automation: selected, runs }}
      watchlists={watchlists.map((w) => ({ id: w.id, name: w.name }))}
      accounts={accounts.map((a) => ({ id: a.id, name: a.name }))}
      devices={devices}
      publicKey={vapidConfigFromEnv()?.publicKey ?? null}
    />
  );
}

async function News({ db, userId }: { db: Db; userId: string }) {
  const today = automationsToday();
  const [recent, followed] = await Promise.all([eventsRepository(db, userId).between(addDays(today, -30), today), followedSecurityIds(db, userId)]);
  return <NewsPart items={withoutRepeats(recent)} followed={new Set(followed)} today={today} />;
}

async function Dates({ db, userId }: { db: Db; userId: string }) {
  const today = automationsToday();
  return <DatesPart events={await catalystsRepository(db, userId).between(today, addDays(today, 365))} today={today} />;
}
