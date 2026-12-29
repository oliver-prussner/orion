import { fullDate } from "@/lib/ui/dates";
import { companyHref } from "@/lib/company-links";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { findUser } from "@/core/db/repositories/users";
import { databaseConfigured } from "@/core/db/server";
import { dateInTimeZone, signedDollars, type Decimal } from "@/core/finance";
import type { CalendarEntry } from "@/core/catalysts/calendar";
import { longDate, shortDate } from "@/lib/ui/dates";
import { Empty, Halves, HeroValue, LinkRow, List, PageTitle, Row, Section, Tag, type HeroFigure } from "@/lib/ui/kit";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { dashboardModule } from "../index";
import type { AttentionItem } from "../services/attention";
import { pushSubscriptionsRepository } from "@/core/db/repositories/push-subscriptions";
import { vapidConfigFromEnv } from "@/core/notifications/push";
import { loadWaitFor } from "@/core/research/pick-price";
import { DASHBOARD_WIDGETS, readLayout, type WidgetId, type WidgetSetting } from "../services/layout";
import { COMING_UP_DAYS, loadDashboard, type CurrencyTotals, type DashboardData } from "../services/load-dashboard";
import { riskWords, weeklyPicks, type OpportunityCard } from "../services/opportunities";
import { todaySentence } from "../services/today";
import { layoutAction } from "./actions";
import { grouped, percent, tone } from "./format";
import { PicksTrackRecord } from "./picks-track-record";
import { WaitForLine } from "./wait-for-line";

/** Today: what to do, what changed, and how the portfolio is going, in that order of need (D-069). */
export function DashboardPage() {
  return (
    <section className="page">
      <PageTitle
        title={dashboardModule.label}
        action={
          <Link className="text-[0.9375rem] font-semibold text-accent" href="/briefing">
            Weekly briefing
          </Link>
        }
      />
      <Suspense fallback={<LoadingScreen parts={["sentence", "figure", 5]} className="mt-4 flex flex-col gap-6" />}>
        <TodayContent />
      </Suspense>
    </section>
  );
}

async function TodayContent() {
  // Per-user data: always render at request time, never at build.
  await connection();
  if (!databaseConfigured()) {
    return <Notice>The database is not connected in this environment, so there is nothing to show yet.</Notice>;
  }
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;

  const [data, row] = await Promise.all([loadDashboard(db, user.id, dateInTimeZone(new Date(), "Australia/Sydney")), findUser(db, user.id)]);
  const layout = readLayout(row?.dashboardLayout ?? null);
  return (
    <>
      <p className="mt-0.5 text-[0.9375rem] text-muted">{longDate(data.asOf)}</p>
      <p className="mt-3 text-lg leading-snug font-medium">{todaySentence(data.attention, data.buyPrices)}</p>
      <Halves>
        <>
          <PortfolioHero data={data} />
          <ToDo items={data.attention} />
        </>
        <>
          {layout
            .filter((w) => w.visible)
            .map((w) => {
              const Widget = WIDGETS[w.id];
              return <Widget key={w.id} data={data} />;
            })}
          <ArrangeToday layout={layout} />
        </>
      </Halves>
    </>
  );
}

const WIDGETS: Record<WidgetId, (props: { data: DashboardData }) => ReactNode> = {
  changes: Changes,
  "buy-prices": BuyPrices,
  opportunities: Picks,
  "coming-up": ComingUp,
};

function PortfolioHero({ data }: { data: DashboardData }) {
  if (data.snapshot.accounts.length === 0) {
    return (
      <Section title="Your portfolio" id="portfolio">
        <Empty
          action={
            <Link className="btn-primary" href="/portfolio/trades">
              Add your account
            </Link>
          }
        >
          Add your CommSec account and import your trades to see what your shares are worth.
        </Empty>
      </Section>
    );
  }
  return (
    <section aria-labelledby="portfolio" className="min-w-0">
      <h2 id="portfolio" className="sr-only">
        Your portfolio
      </h2>
      <Link href="/portfolio" className="block card p-[1.125rem]">
        {data.totals.length === 0 ? <p>Your holdings can&apos;t be worked out yet. See the first thing to do.</p> : data.totals.map((t) => <HeroTotals key={t.currency} t={t} data={data} />)}
      </Link>
    </section>
  );
}

function HeroTotals({ t, data }: { t: CurrencyTotals; data: DashboardData }) {
  const { summary: s, week } = t;
  const dates = [...new Set(data.snapshot.accounts.flatMap((a) => (a.valuation?.holdings ?? []).flatMap((h) => (h.price ? [h.price.date] : []))))].sort();
  if (s.priced === 0) {
    return (
      <div className="border-t border-border pt-4 first:border-0 first:pt-0">
        <p className="text-sm text-muted">Your portfolio</p>
        <p className="mt-1">{s.holdings === 0 ? "No shares held right now." : "Waiting for prices. They arrive overnight."}</p>
      </div>
    );
  }
  return (
    <HeroValue
      label={`Your portfolio${dates.length > 0 ? ` at the ${shortDate(dates.at(-1)!, data.asOf)} close` : ""}`}
      value={`$${grouped(s.pricedValue, 0)}`}
      unit={t.currency}
      figures={[
        week ? { label: "This week", ...gain(week.change, week.fraction) } : { label: "This week", text: "Not known yet", tone: "unknown" },
        { label: "Since you bought", ...gain(s.unrealisedGain, s.unrealisedReturn) },
      ]}
      note={s.complete ? null : `${s.priced} of ${s.holdings} holdings have a price. The rest are left out.`}
    />
  );
}

function gain(amount: Decimal, fraction: Decimal | null): Pick<HeroFigure, "text" | "detail" | "tone"> {
  return { text: signedDollars(amount), detail: fraction && percent(fraction), tone: amount.isZero() ? undefined : amount.isNegative() ? "down" : "up" };
}

const TAG_TONES = { Decide: "attention", Fix: "attention", Read: "info", Update: "plain", Check: "plain" } as const;
/** Rows shown before the rest fold away. */
const TODO_SHOWN = 5;

function ToDo({ items }: { items: readonly AttentionItem[] }) {
  const row = (i: AttentionItem, n: number) => (
    <LinkRow key={n} href={i.href} tag={<Tag tone={TAG_TONES[i.tag]}>{i.tag}</Tag>} title={i.title} detail={<span className="line-clamp-3">{i.detail}</span>} />
  );
  return (
    <Section title="To do" id="to-do">
      {items.length === 0 ? (
        <Empty>Nothing to do. Orion checks prices and news every day and puts anything that needs you here.</Empty>
      ) : (
        <div className="arrive">
          <Folded items={items.map(row)} shown={TODO_SHOWN} label="To do" />
        </div>
      )}
    </Section>
  );
}

/** A list that shows its first rows and folds the rest. No client JavaScript. */
function Folded({ items, shown, label }: { items: ReactNode[]; shown: number; label: string }) {
  // One row over is shown rather than hidden behind a button.
  const cut = items.length <= shown + 1 ? items.length : shown;
  const rest = items.length - cut;
  return (
    <div className="flex flex-col gap-2">
      <List label={label}>{items.slice(0, cut)}</List>
      {rest > 0 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center px-1 text-[0.9375rem] font-semibold text-accent">Show {rest} more</summary>
          <List label={`${label}, continued`}>{items.slice(cut)}</List>
        </details>
      )}
    </div>
  );
}

function Changes({ data }: { data: DashboardData }) {
  return (
    <Section
      title="What changed this week"
      id="changes"
      action={
        data.changes.length > 0 && (
          <Link className="font-semibold text-accent" href="/briefing">
            See it all
          </Link>
        )
      }
    >
      {data.followed === 0 ? (
        <Empty
          action={
            <Link className="font-semibold text-accent" href="/watchlists">
              Make a watchlist
            </Link>
          }
        >
          Follow some companies and their news and price moves will show here.
        </Empty>
      ) : data.changes.length === 0 ? (
        <Empty>A quiet week. None of the companies you follow had big news or moved 5% or more.</Empty>
      ) : (
        <Folded
          shown={5}
          label="What changed this week"
          items={data.changes.map((c) => (
            <LinkRow
              key={c.securityId}
              href={`/research/security/${c.securityId}`}
              title={
                <>
                  {c.ticker} {c.held && <span className="text-[0.84375rem] font-normal text-muted">you own it</span>}
                </>
              }
              detail={
                c.news ? (
                  <span className="line-clamp-2">
                    {c.news.title} · {shortDate(c.news.on, data.asOf)}
                    {c.news.more > 0 && ` · ${c.news.more} more`}
                  </span>
                ) : (
                  "Price move, no big news"
                )
              }
              right={c.move && <span className={`figure ${tone(c.move)}`}>{percent(c.move)}</span>}
            />
          ))}
        />
      )}
    </Section>
  );
}

function BuyPrices({ data }: { data: DashboardData }) {
  const more = data.followed - data.buyPrices.length;
  return (
    <Section title="Closest to your buy price" id="buy-prices">
      {data.buyPrices.length === 0 ? (
        <Empty
          action={
            <Link className="font-semibold text-accent" href="/valuation">
              Value a company
            </Link>
          }
        >
          No company has a buy price yet. It comes from a saved valuation and the yearly return you want.
        </Empty>
      ) : (
        <>
          <List label="Closest to your buy price">
            {data.buyPrices.slice(0, 4).map((b) => (
              <LinkRow
                key={b.securityId}
                href={`/research/security/${b.securityId}`}
                title={b.ticker}
                detail={`${b.price.toFixed(2)} now, buy at ${b.buyBelow.toFixed(2)} ${b.currency} or less`}
                right={b.toFall ? <span className="font-normal">needs to fall {percent(b.toFall).replace("+", "")}</span> : <span className="text-positive">At your price</span>}
              />
            ))}
          </List>
          <p className="mt-2 px-1 text-[0.84375rem] text-muted">
            The price that should give the yearly return you want, from each saved valuation.{more > 0 && ` ${more} ${more === 1 ? "company you follow has" : "companies you follow have"} no buy price yet.`}
          </p>
        </>
      )}
    </Section>
  );
}

const ACTION_LABELS = {
  buy_candidate: "Buy candidate",
  wait_for_price: "Good company, wait for a better price",
  special_situation: "Special situation",
  not_now: "Not now",
  insufficient_evidence: "Not enough evidence",
} as const;

const BEAR_VERDICTS = { strong: "strong", moderate: "moderate", weak: "weak", insufficient_evidence: "not enough evidence" } as const;

/**
 * Orion's picks (D-041 Phase 1): up to five companies whose opportunity score clears the cut-off with a buy or
 * special-situation verdict, each opening to its full case; then the other scored companies, folded.
 */
function Picks({ data }: { data: DashboardData }) {
  const { cards, more, notEnoughEvidence } = data.opportunities;
  if (cards.length === 0 && notEnoughEvidence.length === 0) {
    return (
      <Section title="Orion's picks" id="top-opportunities">
        <Empty
          action={
            <Link className="font-semibold text-accent" href={data.waitingScores > 0 ? "/research/waiting#score-drafts" : "/research"}>
              {data.waitingScores > 0 ? "See the proposed scores" : "Open Companies"}
            </Link>
          }
        >
          {data.waitingScores > 0
            ? `No picks yet. ${data.waitingScores} proposed ${data.waitingScores === 1 ? "score is" : "scores are"} waiting for you, and Orion picks from the ones you save.`
            : "No picks yet. Orion picks the best companies once some have scores."}
        </Empty>
        <NewFinds finds={data.newFinds} />
      </Section>
    );
  }
  const { picks, cutoff } = weeklyPicks(cards);
  const others = cards.filter((c) => !picks.includes(c));
  return (
    <Section title="Orion's picks" id="top-opportunities">
      {picks.length === 0 ? (
        <p className="card p-4 text-[0.9375rem]">
          <strong>No strong ideas this week.</strong>{" "}
          <span className="text-muted">
            {cards.length === 0
              ? "Orion has looked, but doesn't have enough evidence to score any company yet."
              : "None of the companies Orion has scored is good enough at today's price. Waiting is a decision too."}
          </span>
          {others.length > 0 && (
            <Suspense fallback={null}>
              <ClosestPicks cards={others} asOf={data.asOf} />
            </Suspense>
          )}
        </p>
      ) : (
        <ol aria-label="Orion's picks" className="card divide-y divide-border px-4 text-[0.9375rem]">
          {picks.map((c, i) => (
            <li key={c.securityId} aria-label={`${i + 1}. ${c.ticker}`}>
              <details>
                <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 py-3">
                  <span className="min-w-0">
                    <span className="block font-semibold">
                      {i + 1}. {c.ticker}
                    </span>
                    <span className="block text-[0.84375rem] text-muted">{c.name}</span>
                  </span>
                  <span className="shrink-0 text-right tabular-nums">
                    <span className="block font-semibold">{c.score.toFixed(0)}/100</span>
                    {c.buyBelow && <span className="block text-[0.84375rem] text-muted">buy below {c.buyBelow.price.toFixed(2)}</span>}
                  </span>
                </summary>
                <div className="pb-4 text-sm">
                  <PickCard card={c} />
                </div>
              </details>
            </li>
          ))}
        </ol>
      )}
      <NewFinds finds={data.newFinds} />
      <details className="mt-2">
        <summary className="flex min-h-11 cursor-pointer items-center px-1 text-[0.9375rem] font-semibold text-accent">How the scores look and past picks did</summary>
        <div className="card p-4">
          {others.length > 0 && (
            <>
              <h3 className="text-sm font-medium">Other scored companies</h3>
              <ul aria-label="Other scored companies" className="mt-1 flex flex-col text-sm">
                {others.map((c) => (
                  <li key={c.securityId}>
                    <Link className="flex min-h-9 items-center justify-between gap-3 hover:underline" href={companyHref(c.securityId, "scores")}>
                      <span>
                        <span className="font-medium">{c.ticker}</span>
                        {c.action && <span className="text-muted"> · {ACTION_LABELS[c.action]}</span>}
                      </span>
                      <span className="shrink-0 tabular-nums">{c.score.toFixed(1)}/100</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          {more > 0 && <p className="mt-2 text-xs text-muted">{more} more scored companies are not shown.</p>}
          {notEnoughEvidence.length > 0 && <p className="mt-2 text-xs text-muted">Not enough evidence to score: {notEnoughEvidence.map((n) => n.ticker).join(", ")}.</p>}
          <PicksTrackRecord record={data.picksTrackRecord} />
          <p className="mt-3 text-xs text-muted">
            Picks need an opportunity score of at least {cutoff} after hard rules and a buy or special-situation verdict, from held, watched and found companies. Scores
            are a guide for research, not advice.
          </p>
        </div>
      </details>
    </Section>
  );
}

/** The best new finds, which cannot be picks until ollie accepts their drafts. */
function NewFinds({ finds }: { finds: DashboardData["newFinds"] }) {
  if (finds.length === 0) return null;
  return (
    <div className="mt-3">
      <p className="mb-2.5 text-sm text-muted">Best new finds. A draft score counts, and can become a pick, once you accept it.</p>
      <List label="Best new finds">
        {finds.map((c) => (
          <LinkRow key={c.id} href={companyHref(c.id)} title={c.name} detail={c.sector ? `${c.code} · ${c.sector}` : c.code} right={c.score!.total!.toFixed(0)} rightDetail="Draft score" />
        ))}
      </List>
    </div>
  );
}

/** With no picks today: the share price at which each of the best-scored companies would become one. Worked out after the page shows, as it scores each company at many prices. */
async function ClosestPicks({ cards, asOf }: { cards: readonly OpportunityCard[]; asOf: DashboardData["asOf"] }) {
  const ctx = await requireUserDb();
  if (!ctx.ok) return null;
  const [{ looked, waiting }, devices] = await Promise.all([
    loadWaitFor(ctx.db, ctx.user.id, cards, asOf),
    vapidConfigFromEnv() ? pushSubscriptionsRepository(ctx.db, ctx.user.id).list() : null,
  ]);
  return (
    <>
      <WaitForLine looked={looked} waiting={waiting} />
      {devices?.length === 0 && (
        <span className="mt-2 block text-muted">
          Orion can tell you when one becomes a pick.{" "}
          <Link className="font-semibold text-accent" href="/automations?show=watching#on-your-phone">
            Turn on phone alerts
          </Link>
        </span>
      )}
    </>
  );
}

const FOLLOWED_WORDS = { held: "You hold it", watched: "On a watchlist", found: "Found by Orion (not held or watched)" } as const;

function PickCard({ card: c }: { card: OpportunityCard }) {
  const below = c.buyBelow && c.price && c.buyBelow.currency === c.price.currency ? c.price.close.lessThanOrEqualTo(c.buyBelow.price) : null;
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-3">
        <Link className="font-semibold text-accent" href={companyHref(c.securityId, "scores")}>
          Open {c.ticker}
        </Link>
        <span className="text-xs text-muted">{FOLLOWED_WORDS[c.followed]}</span>
      </div>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        <dt className="text-muted">Opportunity</dt>
        <dd className="tabular-nums">
          {c.score.toFixed(1)}/100 (range {c.range.low.toFixed(0)}–{c.range.high.toFixed(0)}){c.capped && " after a hard rule"}
          {c.action && <> · {ACTION_LABELS[c.action]}</>}
        </dd>
        <dt className="text-muted">Buy below</dt>
        <dd className="tabular-nums">
          {c.buyBelow ? (
            <>
              {c.buyBelow.price.toFixed(2)} {c.buyBelow.currency}
              {c.price ? (
                <>
                  {" "}
                  vs {c.price.close.toFixed(2)} {c.price.currency} on {fullDate(c.price.date)}
                  {below !== null && <strong>{below ? " · at or below: meets your bar" : " · above: wait for a lower price"}</strong>}
                </>
              ) : (
                " · no price stored"
              )}
              <span className="block text-xs text-muted">
                Price for a {c.buyBelow.targetReturn.times(100).toFixed(1)}% yearly expected return over {c.buyBelow.years} years (your required return plus a margin)
              </span>
            </>
          ) : (
            <span className="text-muted">Needs a saved valuation and a required return in your investment policy</span>
          )}
        </dd>
        <dt className="text-muted">Quality</dt>
        <dd className="tabular-nums">{c.quality ? (c.quality.total ? `${c.quality.total.toFixed(1)}/100, confidence ${c.quality.grade}` : `not enough evidence (confidence ${c.quality.grade})`) : "Not scored yet"}</dd>
        <dt className="text-muted">Risk</dt>
        <dd>{c.risk ? riskWords(c.risk) : "Not rated: under a month of prices stored"}</dd>
        <dt className="text-muted">Confidence</dt>
        <dd>
          {c.confidence} · scored {c.asOf}
        </dd>
        <dt className="text-muted">Top reason</dt>
        <dd>{c.reasons[0]}</dd>
        <dt className="text-muted">Bear case</dt>
        <dd>
          {c.bearCase ? (
            <>
              {c.bearCase.summary} <span className="text-xs text-muted">(v{c.bearCase.versionNumber}, judged {BEAR_VERDICTS[c.bearCase.verdict]})</span>
            </>
          ) : (
            <span className="text-muted">No published bear case</span>
          )}
          {c.bearValue && (
            <span className="block text-xs text-muted tabular-nums">
              Bear-case value {c.bearValue.bearValue.toFixed(2)} {c.bearValue.currency} (valuation v{c.bearValue.versionNumber})
            </span>
          )}
        </dd>
        <dt className="text-muted">Proven wrong if</dt>
        <dd>
          {c.provenWrong.length === 0 ? (
            <span className="text-muted">Not written yet: answer &quot;What would invalidate it&quot; on the idea card or add kill criteria to the thesis</span>
          ) : (
            <ul className="list-disc pl-4">
              {c.provenWrong.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
        </dd>
        <dt className="text-muted">Portfolio fit</dt>
        <dd>
          {c.fitWarnings.length === 0 ? (
            <span className="text-muted">No limit warnings</span>
          ) : (
            <ul className="list-disc pl-4">
              {c.fitWarnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          <Link className="block text-xs underline" href="/portfolio/fit">
            Try an amount in Portfolio fit
          </Link>
        </dd>
      </dl>
    </>
  );
}

/** The catalyst calendar's next 30 days (issue #115): reporting dates, dividends, RBA decisions, index rebalances, typed-in dates. */
function ComingUp({ data }: { data: DashboardData }) {
  return (
    <Section title="Coming up" id="coming-up">
      {data.upcoming.length === 0 ? (
        <Empty>Nothing in the next {COMING_UP_DAYS} days.</Empty>
      ) : (
        <Folded shown={4} label={`Dates in the next ${COMING_UP_DAYS} days`} items={data.upcoming.map((e) => <DateRow key={e.id} e={e} today={data.asOf} />)} />
      )}
    </Section>
  );
}

function DateRow({ e, today }: { e: CalendarEntry; today: string }) {
  const text = {
    title: `${e.ticker ? `${e.ticker}: ` : ""}${e.title}`,
    detail: (
      <>
        {e.sourceDescription}
        {e.watch.length > 0 && <span className="block">Watch: {e.watch.join("; ")}</span>}
      </>
    ),
    right: <span className="font-normal">{shortDate(e.eventDate, today)}</span>,
  };
  return e.securityId ? <LinkRow href={`/research/security/${e.securityId}`} {...text} /> : <Row {...text} />;
}

/** Choose, order and hide the parts below To do (issue #105). Plain forms: no client JavaScript. */
function ArrangeToday({ layout }: { layout: WidgetSetting[] }) {
  const label = (id: WidgetId) => DASHBOARD_WIDGETS.find((w) => w.id === id)!.label;
  const hidden = layout.filter((w) => !w.visible).length;
  return (
    <details className="px-1 text-[0.9375rem]">
      <summary className="flex min-h-11 cursor-pointer items-center text-muted">Arrange this screen{hidden > 0 ? ` (${hidden} hidden)` : ""}</summary>
      <p className="mt-1 text-muted">Your portfolio and To do always come first. Choose the order of the rest and hide what you don&apos;t use.</p>
      <ol aria-label="Parts of this screen" className="card mt-3 divide-y divide-border px-4">
        {layout.map((w, i) => (
          <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <span className={w.visible ? "" : "text-muted line-through"}>{label(w.id)}</span>
            <span className="flex gap-2">
              <LayoutButton op="up" id={w.id} disabled={i === 0} name={`Move ${label(w.id)} up`}>
                Up
              </LayoutButton>
              <LayoutButton op="down" id={w.id} disabled={i === layout.length - 1} name={`Move ${label(w.id)} down`}>
                Down
              </LayoutButton>
              <LayoutButton op={w.visible ? "hide" : "show"} id={w.id} name={`${w.visible ? "Hide" : "Show"} ${label(w.id)}`}>
                {w.visible ? "Hide" : "Show"}
              </LayoutButton>
            </span>
          </li>
        ))}
      </ol>
      <form action={layoutAction} className="mt-3">
        <input type="hidden" name="op" value="reset" />
        <button type="submit" className="text-muted underline">
          Reset to the usual order
        </button>
      </form>
    </details>
  );
}

function LayoutButton({ op, id, name, disabled = false, children }: { op: string; id: WidgetId; name: string; disabled?: boolean; children: ReactNode }) {
  return (
    <form action={layoutAction}>
      <input type="hidden" name="op" value={op} />
      <input type="hidden" name="id" value={id} />
      <button type="submit" aria-label={name} disabled={disabled} className="rounded border border-border px-2.5 py-1 disabled:opacity-40">
        {children}
      </button>
    </form>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return <p className="card mt-5 p-4 text-[0.9375rem]">{children}</p>;
}
