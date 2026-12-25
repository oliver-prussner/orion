import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { ALERT_LEVEL_LABELS, WEEKLY_PUSH_CAP, automationsToday, describeSchedule } from "@/core/automations";
import { catalystsRepository, type CatalystEvent } from "@/core/db/repositories/catalysts";
import { readableTitle, withoutRepeats } from "@/core/events/routine";
import { eventSourceName, eventsRepository, type OrionEvent } from "@/core/db/repositories/events";
import { addDays, whenFrom, type PlainDate } from "@/core/finance";
import { automationsRepository, type AlertRow, type AutomationRow, type AutomationRunRow } from "@/core/db/repositories/automations";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { followedSecurityIds, watchlistsRepository } from "@/core/db/repositories/watchlists";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { pushSubscriptionsRepository, type PushSubscriptionRow } from "@/core/db/repositories/push-subscriptions";
import { vapidConfigFromEnv } from "@/core/notifications/push";
import { automationsModule } from "../index";
import { describeRule, sydneyTime } from "../services/describe";
import {
  deleteAutomationAction,
  dismissAlertAction,
  markAlertReadAction,
  markAllReadAction,
  removePushSubscriptionAction,
  runNowAction,
  sendTestPushAction,
  toggleAutomationAction,
  rateAlertAction,
} from "./actions";
import { deleteCatalystAction } from "./catalyst-actions";
import { deleteEventAction } from "./event-actions";
import { NewEventForm } from "./event-form";
import { EVENT_CATEGORY_LABELS, EVENT_KIND_LABELS } from "./event-labels";
import { NewCatalystForm } from "./catalyst-form";
import { CATALYST_KIND_LABELS } from "./catalyst-labels";
import { NewAutomationForm } from "./forms";
import { EnableNotifications } from "./notifications";
import { requireUserDb } from "@/core/auth/require-user-db";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export function AutomationsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="mx-auto max-w-6xl px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">{automationsModule.label}</h1>
      <p className="mt-2 text-muted">{automationsModule.summary}</p>
      <p className="mt-1 text-sm text-muted">Automations only read Orion&apos;s data and raise alerts. They never place trades or move money.</p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <AutomationsContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="mt-8 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted">{children}</p>;
}

const button = "rounded border border-border px-2 py-1 text-xs";

async function AutomationsContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;

  const repo = automationsRepository(db, user.id);
  const params = await searchParams;
  const selectedId = typeof params.automation === "string" ? params.automation : null;
  const [list, latest, alerts, watchlists, accounts] = await Promise.all([
    repo.list(),
    repo.latestRuns(),
    repo.listAlerts(),
    watchlistsRepository(db, user.id).listWatchlists(),
    portfolioRepository(db, user.id).listAccounts(),
  ]);
  const today = automationsToday();
  const [devices, catalysts, recent, followed] = await Promise.all([
    pushSubscriptionsRepository(db, user.id).list(),
    catalystsRepository(db, user.id).between(today, addDays(today, 365)),
    eventsRepository(db, user.id).between(addDays(today, -30), today),
    followedSecurityIds(db, user.id),
  ]);
  const vapid = vapidConfigFromEnv();
  const accountNames = new Map(accounts.map((a) => [a.id, a.name]));
  const securityIds = [...new Set([...list.map((a) => a.securityId), ...alerts.map((a) => a.securityId)].filter((x): x is string => x !== null))];
  const securities = await securityMasterRepository(db).findByIds(securityIds);
  const watchlistNames = new Map(watchlists.map((w) => [w.id, w.name]));
  const selected = list.find((a) => a.id === selectedId) ?? null;
  const runs = selected ? await repo.listRuns(selected.id, 30) : [];

  const targetOf = (a: AutomationRow) =>
    a.securityId
      ? (securities.get(a.securityId)?.ticker ?? "Security")
      : a.watchlistId
        ? `Watchlist: ${watchlistNames.get(a.watchlistId) ?? "deleted"}`
        : a.accountId
          ? `Account: ${accountNames.get(a.accountId) ?? "deleted"}`
          : a.kind === "portfolio_summary" ? "Not set" : "Everything you follow";

  return (
    <div className="mt-8 flex flex-col gap-10">
      <AlertsInbox alerts={alerts} tickers={new Map([...securities].map(([id, s]) => [id, s.ticker]))} />

      <div>
        <h2 className="mb-3 text-lg font-semibold">Your automations</h2>
        {list.length === 0 ? (
          <p className="text-sm text-muted">No automations yet. Add one below.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm" aria-label="Automations">
              <thead className="text-muted">
                <tr>
                  <th className="py-2 pr-4 font-medium">Name</th>
                  <th className="py-2 pr-4 font-medium">Rule</th>
                  <th className="py-2 pr-4 font-medium">On</th>
                  <th className="py-2 pr-4 font-medium">Runs</th>
                  <th className="py-2 pr-4 font-medium">Last run</th>
                  <th className="py-2 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {list.map((a) => (
                  <AutomationRowView key={a.id} automation={a} target={targetOf(a)} lastRun={latest.get(a.id) ?? null} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selected && <RunHistory automation={selected} runs={runs} />}

      <RecentEvents items={withoutRepeats(recent)} followed={new Set(followed)} />

      <CatalystCalendar events={catalysts} today={today} />

      <Notifications devices={devices} publicKey={vapid?.publicKey ?? null} />

      <div>
        <h2 className="mb-3 text-lg font-semibold">New automation</h2>
        <NewAutomationForm watchlists={watchlists.map((w) => ({ id: w.id, name: w.name }))} accounts={accounts.map((a) => ({ id: a.id, name: a.name }))} />
        <p className="mt-3 text-xs text-muted">
          Automations run once a day after the 9 am Sydney data update, on stored end-of-day prices. An alert is raised when a rule first becomes true; it is not repeated while
          the rule stays true.
        </p>
      </div>
    </div>
  );
}

function sourceLabel(e: OrionEvent): string {
  if (e.manual) return `Typed in: ${e.sourceDescription}`;
  return eventSourceName(e.source, e.details);
}

function EventsTable({ items, label }: { items: readonly OrionEvent[]; label: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm" aria-label={label}>
        <thead className="text-muted">
          <tr>
            <th className="py-2 pr-4 font-medium">Date</th>
            <th className="py-2 pr-4 font-medium">Security</th>
            <th className="py-2 pr-4 font-medium">Headline</th>
            <th className="py-2 pr-4 font-medium">Source</th>
            <th className="py-2 font-medium">Actions</th>
          </tr>
        </thead>
        <tbody>
          {items.map((e) => (
            <tr key={e.id} className="border-t border-border align-top">
              <td className="py-2 pr-4">{e.occurredOn}</td>
              <td className="py-2 pr-4">
                {e.securities.map((s, i) => (
                  <span key={s.id}>
                    {i > 0 && ", "}
                    <Link href={`/research/security/${s.id}`} className="font-medium underline">
                      {s.ticker}
                    </Link>
                  </span>
                ))}
              </td>
              <td className="py-2 pr-4">
                {e.url ? (
                  <a href={e.url} target="_blank" rel="noreferrer" className="underline">
                    {readableTitle(e)}
                  </a>
                ) : (
                  readableTitle(e)
                )}
                <div className="text-xs text-muted">
                  {EVENT_KIND_LABELS[e.kind]} · {EVENT_CATEGORY_LABELS[e.category]}
                  {e.materiality === "material" ? " · material" : ""}
                </div>
              </td>
              <td className="py-2 pr-4">{sourceLabel(e)}</td>
              <td className="py-2">
                {e.manual && (
                  <form action={deleteEventAction}>
                    <input type="hidden" name="id" value={e.id} />
                    <button type="submit" className={`${button} text-red-600 dark:text-red-400`} aria-label={`Delete ${e.securities.map((s) => s.ticker).join(" ")} ${e.title}`}>
                      Delete
                    </button>
                  </form>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Events of the last 30 days (issue #199): typed-in announcements and rows from free public sources. */
function RecentEvents({ items, followed }: { items: OrionEvent[]; followed: ReadonlySet<string> }) {
  // Entries added by hand and shared links always stay in view.
  const main = items.filter((e) => e.manual || e.kind === "shared_link" || (e.materiality !== "info" && (e.securities.length === 0 || e.securities.some((s) => followed.has(s.id)))));
  const shown = new Set(main.map((e) => e.id));
  const rest = items.filter((e) => !shown.has(e.id));
  return (
    <div>
      <h2 className="mb-1 text-lg font-semibold">Announcements and filings</h2>
      <p className="mb-3 text-sm text-muted">
        The last 30 days. US filings arrive from SEC EDGAR each night, and changes in ASX short positions from ASIC&rsquo;s daily report (about three business days late, © Australian Securities &amp; Investments Commission); ASX announcements for companies you hold or watch arrive from FinancialFilings during ASX hours and from CommSec alert emails once the Gmail script is set up (Settings); you can also record one by hand below. Add a
        &ldquo;New announcements and filings&rdquo; automation to be alerted.
      </p>
      {items.length === 0 ? (
        <p className="text-sm text-muted">Nothing in the last 30 days.</p>
      ) : (
        <>
          {main.length > 0 ? <EventsTable items={main} label="Announcements and filings" /> : <p className="text-sm text-muted">Only routine notices, or news about companies you do not follow.</p>}
          {rest.length > 0 && (
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer text-muted">
                {rest.length} more: routine notices, and companies you do not hold or watch
              </summary>
              <EventsTable items={rest} label="Routine notices and other companies" />
            </details>
          )}
        </>
      )}
      <div className="mt-4">
        <NewEventForm />
      </div>
    </div>
  );
}

function CatalystCalendar({ events, today }: { events: CatalystEvent[]; today: PlainDate }) {
  return (
    <div>
      <h2 className="mb-1 text-lg font-semibold">Catalyst calendar</h2>
      <p className="mb-3 text-sm text-muted">
        Dates that may move a security: results, AGMs, dividends. Each date records where it came from. Add a &ldquo;Upcoming catalyst dates&rdquo; automation to be reminded.
      </p>
      {events.length === 0 ? (
        <p className="text-sm text-muted">No dates in the next 12 months.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm" aria-label="Catalyst calendar">
            <thead className="text-muted">
              <tr>
                <th className="py-2 pr-4 font-medium">Date</th>
                <th className="py-2 pr-4 font-medium">Security</th>
                <th className="py-2 pr-4 font-medium">Event</th>
                <th className="py-2 pr-4 font-medium">Source</th>
                <th className="py-2 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id} className="border-t border-border align-top">
                  <td className="py-2 pr-4">
                    {e.eventDate}
                    <div className="text-xs text-muted">
                      {whenFrom(today, e.eventDate)}
                      {e.confirmed ? "" : " · expected"}
                    </div>
                  </td>
                  <td className="py-2 pr-4">
                    <Link href={`/research/security/${e.securityId}`} className="font-medium underline">
                      {e.ticker}
                    </Link>
                    <div className="text-xs text-muted">{e.securityName}</div>
                  </td>
                  <td className="py-2 pr-4">
                    {e.title}
                    <div className="text-xs text-muted">{CATALYST_KIND_LABELS[e.kind]}</div>
                  </td>
                  <td className="py-2 pr-4">
                    {e.sourceUrl ? (
                      <a href={e.sourceUrl} target="_blank" rel="noreferrer" className="underline">
                        {e.sourceDescription}
                      </a>
                    ) : (
                      e.sourceDescription
                    )}
                  </td>
                  <td className="py-2">
                    <form action={deleteCatalystAction}>
                      <input type="hidden" name="id" value={e.id} />
                      <button type="submit" className={`${button} text-red-600 dark:text-red-400`} aria-label={`Delete ${e.ticker} ${e.title}`}>
                        Delete
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-4">
        <NewCatalystForm />
      </div>
    </div>
  );
}

function AutomationRowView({ automation: a, target, lastRun }: { automation: AutomationRow; target: string; lastRun: AutomationRunRow | null }) {
  return (
    <tr className="border-t border-border align-top">
      <td className="py-2 pr-4 font-medium">
        {a.name}
        {!a.enabled && <span className="ml-2 text-xs text-muted">(off)</span>}
      </td>
      <td className="py-2 pr-4">{describeRule(a)}</td>
      <td className="py-2 pr-4">{target}</td>
      <td className="py-2 pr-4">{describeSchedule(a)}</td>
      <td className="py-2 pr-4">
        {lastRun ? (
          <>
            <span className={lastRun.status === "failed" ? "text-red-600 dark:text-red-400" : undefined}>{lastRun.status === "failed" ? "Failed" : lastRun.status === "running" ? "Running" : "OK"}</span>
            <span className="text-muted"> · {sydneyTime(lastRun.startedAt)}</span>
            <div className="text-xs text-muted">{lastRun.error ?? lastRun.summary}</div>
          </>
        ) : (
          <span className="text-muted">Not run yet</span>
        )}
      </td>
      <td className="py-2">
        <div className="flex flex-wrap gap-2">
          <form action={runNowAction}>
            <input type="hidden" name="id" value={a.id} />
            <button type="submit" className={button} aria-label={`Run now: ${a.name}`}>
              Run now
            </button>
          </form>
          <form action={toggleAutomationAction}>
            <input type="hidden" name="id" value={a.id} />
            <input type="hidden" name="enabled" value={a.enabled ? "false" : "true"} />
            <button type="submit" className={button}>
              {a.enabled ? "Turn off" : "Turn on"}
            </button>
          </form>
          <Link href={`/automations?automation=${a.id}`} className={button}>
            History
          </Link>
          <form action={deleteAutomationAction}>
            <input type="hidden" name="id" value={a.id} />
            <button type="submit" className={`${button} text-red-600 dark:text-red-400`} aria-label={`Delete ${a.name}`}>
              Delete
            </button>
          </form>
        </div>
      </td>
    </tr>
  );
}

function RunHistory({ automation, runs }: { automation: AutomationRow; runs: AutomationRunRow[] }) {
  return (
    <div>
      <h2 className="mb-3 text-lg font-semibold">Run history: {automation.name}</h2>
      {runs.length === 0 ? (
        <p className="text-sm text-muted">No runs yet.</p>
      ) : (
        <table className="w-full text-left text-sm" aria-label="Run history">
          <thead className="text-muted">
            <tr>
              <th className="py-2 pr-4 font-medium">Started</th>
              <th className="py-2 pr-4 font-medium">How</th>
              <th className="py-2 pr-4 font-medium">Result</th>
              <th className="py-2 pr-4 font-medium">What it did</th>
              <th className="py-2 pr-4 font-medium">Alerts</th>
              <th className="py-2 font-medium">Cost</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.id} className="border-t border-border align-top">
                <td className="py-2 pr-4">{sydneyTime(r.startedAt)}</td>
                <td className="py-2 pr-4">{r.trigger === "schedule" ? "Scheduled" : "Run now"}</td>
                <td className={`py-2 pr-4 ${r.status === "failed" ? "text-red-600 dark:text-red-400" : ""}`}>{r.status === "succeeded" ? "OK" : r.status === "failed" ? "Failed" : "Running"}</td>
                <td className="py-2 pr-4">
                  {r.error ?? r.summary}
                  <TargetDetails results={r.results} />
                </td>
                <td className="py-2 pr-4">{r.alertsRaised}</td>
                <td className="py-2">US${Number(r.costUsd) === 0 ? "0.00" : r.costUsd}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function TargetDetails({ results }: { results: unknown }) {
  const entries = Object.values((results ?? {}) as Record<string, { status: string; reason: string }>);
  if (entries.length === 0) return null;
  return (
    <ul className="mt-1 list-disc pl-5 text-xs text-muted">
      {entries.map((t, i) => (
        <li key={i}>{t.reason}</li>
      ))}
    </ul>
  );
}

const BADGE: Record<AlertRow["materiality"], string> = {
  material: "border-red-600 text-red-600 dark:text-red-400 dark:border-red-400 dark:text-red-400",
  notable: "border-amber-600 text-amber-700 dark:border-amber-400 dark:text-amber-300",
  info: "border-border text-muted",
};

const LEVEL_BADGE: Record<AlertRow["level"], string> = {
  act_now: "border-red-600 bg-red-50 text-red-700 dark:border-red-400 dark:bg-transparent dark:text-red-300",
  review_today: "border-border text-foreground",
  for_record: "border-border text-muted",
};

const LEVEL_ORDER: Record<AlertRow["level"], number> = { act_now: 0, review_today: 1, for_record: 2 };

function AlertsInbox({ alerts: all, tickers }: { alerts: AlertRow[]; tickers: Map<string, string> }) {
  // Unread act-now alerts first (D-041), otherwise newest first as listed.
  const rank = (a: AlertRow) => (a.readAt ? 3 : LEVEL_ORDER[a.level]);
  const alerts = [...all].sort((a, b) => rank(a) - rank(b));
  const unread = alerts.filter((a) => !a.readAt).length;
  return (
    <div>
      <div className="mb-3 flex items-center gap-3">
        <h2 className="text-lg font-semibold">Alerts</h2>
        <span className="text-sm text-muted">{unread === 0 ? "Nothing unread" : `${unread} unread`}</span>
        {unread > 0 && (
          <form action={markAllReadAction}>
            <button type="submit" className={button}>
              Mark all read
            </button>
          </form>
        )}
      </div>
      {alerts.length === 0 ? (
        <p className="text-sm text-muted">No alerts.</p>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Alerts">
          {alerts.map((a) => (
            <li key={a.id} className={`rounded-lg border px-4 py-3 ${a.readAt ? "border-dashed border-border" : "border-border"}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded border px-1.5 text-xs ${LEVEL_BADGE[a.level]}`}>{ALERT_LEVEL_LABELS[a.level]}</span>
                <span className={`rounded border px-1.5 text-xs uppercase ${BADGE[a.materiality]}`}>{a.materiality}</span>
                <span className="font-medium">{a.title}</span>
                <span className="text-xs text-muted">
                  {sydneyTime(a.createdAt)}
                  {a.readAt ? " · read" : ""}
                </span>
              </div>
              <p className="mt-1 text-sm">{a.reason}</p>
              <Evidence evidence={a.evidence} ticker={a.securityId ? tickers.get(a.securityId) : undefined} />
              <div className="mt-2 flex gap-2">
                {!a.readAt && (
                  <form action={markAlertReadAction}>
                    <input type="hidden" name="id" value={a.id} />
                    <button type="submit" className={button}>
                      Mark read
                    </button>
                  </form>
                )}
                <RateAlert id={a.id} rating={a.rating} />
                <form action={dismissAlertAction}>
                  <input type="hidden" name="id" value={a.id} />
                  <button type="submit" className={button}>
                    Dismiss
                  </button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const RATINGS = [
  { value: "worth_reading", label: "Worth reading" },
  { value: "not_useful", label: "Not useful" },
] as const;

function RateAlert({ id, rating }: { id: string; rating: AlertRow["rating"] }) {
  return (
    <div className="flex items-center gap-2" role="group" aria-label="Rate this alert">
      {RATINGS.map((r) => (
        <form key={r.value} action={rateAlertAction}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="rating" value={r.value} />
          <button type="submit" aria-pressed={rating === r.value} className={`${button} ${rating === r.value ? "border-foreground font-medium" : ""}`}>
            {r.label}
          </button>
        </form>
      ))}
    </div>
  );
}

type PriceEvidence = { ticker?: string | null; date: string; close: string; currency: string; provider: string };
type SourceEvidence = { source: string; url: string | null };

function Evidence({ evidence, ticker }: { evidence: unknown; ticker?: string }) {
  const rows = (Array.isArray(evidence) ? evidence : []) as (PriceEvidence | SourceEvidence)[];
  if (rows.length === 0) return null;
  return (
    <details className="mt-1 text-xs text-muted">
      <summary>Evidence</summary>
      <ul className="mt-1 pl-4">
        {rows.map((r, i) =>
          "source" in r ? (
            <li key={i}>
              Source:{" "}
              {r.url ? (
                <a href={r.url} target="_blank" rel="noreferrer" className="underline">
                  {r.source}
                </a>
              ) : (
                r.source
              )}
            </li>
          ) : (
            <li key={i}>
              {r.ticker ?? ticker ?? "Security"} close {r.currency} {r.close} on {r.date} (stored price, provider {r.provider})
            </li>
          ),
        )}
      </ul>
    </details>
  );
}

const LEVEL_TEXT: Record<PushSubscriptionRow["minMateriality"], string> = {
  material: "material alerts",
  notable: "notable and material alerts",
  info: "every alert",
};

function Notifications({ devices, publicKey }: { devices: PushSubscriptionRow[]; publicKey: string | null }) {
  return (
    <div>
      <h2 className="mb-3 text-lg font-semibold">Notifications</h2>
      <p className="mb-2 text-sm text-muted">
        Only &ldquo;Act now&rdquo; alerts are pushed (a broken kill criterion, a raise, takeover or guidance change at a holding, a price reaching its margin of safety), at most {WEEKLY_PUSH_CAP} in any seven days. &ldquo;Review today&rdquo; alerts wait here and in the daily digest; &ldquo;For the record&rdquo; ones go to the weekly briefing.
      </p>
      {publicKey === null ? (
        <p className="text-sm text-muted">Push notifications are not set up on the server yet (the VAPID keys are missing), so alerts only appear here.</p>
      ) : (
        <EnableNotifications publicKey={publicKey} />
      )}
      {devices.length > 0 && (
        <ul className="mt-3 flex flex-col gap-2 text-sm" aria-label="Devices">
          {devices.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3">
              <span className="font-medium">{d.label}</span>
              <span className="text-muted">
                {LEVEL_TEXT[d.minMateriality]}
                {d.lastSuccessAt ? ` · last delivered ${sydneyTime(d.lastSuccessAt)}` : ""}
                {d.failureCount > 0 ? ` · ${d.failureCount} failed` : ""}
              </span>
              <form action={removePushSubscriptionAction}>
                <input type="hidden" name="id" value={d.id} />
                <button type="submit" className={button}>
                  Remove
                </button>
              </form>
            </li>
          ))}
          {publicKey !== null && (
            <li>
              <form action={sendTestPushAction}>
                <button type="submit" className={button}>
                  Send a test notification
                </button>
              </form>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
