import Link from "next/link";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { signedInUser } from "@/core/auth/server";
import { findUser } from "@/core/db/repositories/users";
import { databaseConfigured, getDb } from "@/core/db/server";
import {
  dateInTimeZone,
  NEAR_LIMIT_POINTS,
  type PolicyRuleLevel,
} from "@/core/finance";
import { ruleText } from "@/core/portfolio";
import { dashboardModule } from "../index";
import {
  DASHBOARD_WIDGETS,
  readLayout,
  type WidgetId,
  type WidgetSetting,
} from "../services/layout";
import {
  loadDashboard,
  type CurrencyTotals,
  type DashboardData,
} from "../services/load-dashboard";
import { riskWords } from "../services/opportunities";
import { layoutAction } from "./actions";
import { grouped, percent, tone } from "./format";

export function DashboardPage() {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">
        {dashboardModule.label}
      </h1>
      <p className="mt-2 text-muted">{dashboardModule.summary}</p>
      <p className="mt-2 text-sm">
        <Link className="underline" href="/briefing">
          Weekly briefing
        </Link>
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <DashboardContent />
      </Suspense>
    </section>
  );
}

async function DashboardContent() {
  // Per-user data: always render at request time, never at build.
  await connection();
  if (!databaseConfigured()) {
    return (
      <Notice>
        The database is not connected in this environment, so there is nothing
        to show yet.
      </Notice>
    );
  }
  const user = await signedInUser();
  if (!user) return <Notice>Please sign in again.</Notice>;

  const db = getDb();
  const [data, row] = await Promise.all([
    loadDashboard(db, user.id, dateInTimeZone(new Date(), "Australia/Sydney")),
    findUser(db, user.id),
  ]);
  const layout = readLayout(row?.dashboardLayout ?? null);
  return (
    <div className="mt-8 grid gap-6 md:grid-cols-2">
      <p className="text-sm text-muted md:col-span-2">
        Values use the latest stored closing prices on or before {data.asOf}{" "}
        (Sydney date).
      </p>
      <Attention data={data} />
      {layout
        .filter((w) => w.visible)
        .map((w) => {
          const Widget = WIDGETS[w.id];
          return <Widget key={w.id} data={data} />;
        })}
      <ArrangeDashboard layout={layout} />
    </div>
  );
}

const WIDGETS: Record<WidgetId, (props: { data: DashboardData }) => ReactNode> =
  {
    portfolio: PortfolioSummary,
    opportunities: TopOpportunities,
    "watchlist-moves": WatchlistMoves,
    research: Research,
    "valuation-gaps": ValuationGaps,
    "portfolio-rules": PortfolioRulesCard,
  };

/** Choose, order and hide widgets (issue #105). Plain forms: no client JavaScript. */
function ArrangeDashboard({ layout }: { layout: WidgetSetting[] }) {
  const label = (id: WidgetId) =>
    DASHBOARD_WIDGETS.find((w) => w.id === id)!.label;
  const hidden = layout.filter((w) => !w.visible).length;
  return (
    <details className="rounded-lg border border-border p-4 text-sm md:col-span-2">
      <summary className="cursor-pointer text-muted">
        Arrange dashboard{hidden > 0 ? ` (${hidden} hidden)` : ""}
      </summary>
      <p className="mt-3 text-muted">
        Needs attention always comes first. Choose the order of the rest and
        hide what you don&apos;t use.
      </p>
      <ol aria-label="Dashboard widgets" className="mt-3 flex flex-col gap-2">
        {layout.map((w, i) => (
          <li key={w.id} className="flex flex-wrap items-center gap-2">
            <span
              className={`w-40 ${w.visible ? "" : "text-muted line-through"}`}
            >
              {label(w.id)}
            </span>
            <LayoutButton
              op="up"
              id={w.id}
              disabled={i === 0}
              name={`Move ${label(w.id)} up`}
            >
              Up
            </LayoutButton>
            <LayoutButton
              op="down"
              id={w.id}
              disabled={i === layout.length - 1}
              name={`Move ${label(w.id)} down`}
            >
              Down
            </LayoutButton>
            <LayoutButton
              op={w.visible ? "hide" : "show"}
              id={w.id}
              name={`${w.visible ? "Hide" : "Show"} ${label(w.id)}`}
            >
              {w.visible ? "Hide" : "Show"}
            </LayoutButton>
          </li>
        ))}
      </ol>
      <form action={layoutAction} className="mt-3">
        <input type="hidden" name="op" value="reset" />
        <button type="submit" className="text-muted underline">
          Reset to the default layout
        </button>
      </form>
    </details>
  );
}

function LayoutButton({
  op,
  id,
  name,
  disabled = false,
  children,
}: {
  op: string;
  id: WidgetId;
  name: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <form action={layoutAction}>
      <input type="hidden" name="op" value={op} />
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        aria-label={name}
        disabled={disabled}
        className="rounded border border-border px-2 py-0.5 disabled:opacity-40"
      >
        {children}
      </button>
    </form>
  );
}

function Attention({ data }: { data: DashboardData }) {
  return (
    <Card title="Needs attention" headingId="attention" wide>
      {data.attention.length === 0 ? (
        <p className="text-sm text-muted">Nothing needs your attention.</p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {data.attention.map((item, i) => (
            <li key={i} className="flex gap-2">
              <span
                aria-hidden
                className={
                  item.kind === "ledger" ||
                  item.kind === "thesis-broken" ||
                  item.kind === "policy" ||
                  (item.kind === "digest" && item.text.includes("act on now"))
                    ? "text-red-600 dark:text-red-400"
                    : "text-amber-600"
                }
              >
                ●
              </span>
              <Link className="hover:underline" href={item.href}>
                {item.text}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function PortfolioSummary({ data }: { data: DashboardData }) {
  const { snapshot } = data;
  return (
    <Card title="Portfolio" headingId="portfolio" wide>
      {snapshot.accounts.length === 0 ? (
        <Pending>
          No accounts yet.{" "}
          <Link className="underline" href="/portfolio">
            Add your CommSec account
          </Link>{" "}
          and import its statements to see your portfolio here.
        </Pending>
      ) : data.totals.length === 0 ? (
        <Pending>
          Holdings cannot be worked out yet; see Needs attention.
        </Pending>
      ) : (
        <div className="flex flex-col gap-6">
          {data.totals.map((t) => (
            <Totals
              key={t.currency}
              totals={t}
              financialYear={data.financialYear}
            />
          ))}
          <TopHoldings data={data} />
          <Link className="text-sm underline" href="/portfolio">
            Open Portfolio
          </Link>
        </div>
      )}
    </Card>
  );
}

function Totals({
  totals,
  financialYear,
}: {
  totals: CurrencyTotals;
  financialYear: number;
}) {
  const { summary: s, thisYear, currency } = totals;
  const unpriced = s.holdings - s.priced;
  return (
    <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      <Stat label={`Market value (${currency})`}>
        {s.priced === 0 ? (
          <span className="text-muted">Pending prices</span>
        ) : (
          <>
            {grouped(s.pricedValue, 2)}
            {!s.complete && (
              <span className="block text-xs font-normal text-muted">
                {s.priced} of {s.holdings} holdings priced; {unpriced} left out
              </span>
            )}
          </>
        )}
      </Stat>
      <Stat label={`Cost base (${currency})`}>
        {grouped(s.costBase, 2)}
        <span className="block text-xs font-normal text-muted">
          {s.holdings} holding{s.holdings === 1 ? "" : "s"}
        </span>
      </Stat>
      <Stat label="Unrealised gain">
        {s.priced === 0 ? (
          <span className="text-muted">Pending prices</span>
        ) : (
          <span className={tone(s.unrealisedGain)}>
            {grouped(s.unrealisedGain, 2)}
            {s.unrealisedReturn && (
              <span className="block text-xs font-normal">
                {percent(s.unrealisedReturn)}
                {!s.complete && " on priced holdings"}
              </span>
            )}
          </span>
        )}
      </Stat>
      <Stat label={`FY${financialYear} realised`}>
        {thisYear ? (
          <>
            <span
              className={
                thisYear.netCapitalLoss.isPositive()
                  ? tone(thisYear.netCapitalLoss.negated())
                  : tone(thisYear.netCapitalGain)
              }
            >
              {thisYear.netCapitalLoss.isPositive()
                ? `loss ${grouped(thisYear.netCapitalLoss, 2)}`
                : `gain ${grouped(thisYear.netCapitalGain, 2)}`}
            </span>
            <span className="block text-xs font-normal text-muted">
              dividends {grouped(thisYear.dividends, 2)}
            </span>
          </>
        ) : (
          <span className="text-muted">None yet</span>
        )}
      </Stat>
    </dl>
  );
}

function TopHoldings({ data }: { data: DashboardData }) {
  const { snapshot } = data;
  const holdings = snapshot.accounts.flatMap((a) =>
    (a.valuation?.holdings ?? []).map((h) => ({
      ...h,
      account: a.account,
      weight:
        a.weights.find((w) => w.securityId === h.securityId)?.weight ?? null,
    })),
  );
  if (holdings.length === 0)
    return <p className="text-sm text-muted">No open holdings.</p>;
  // Largest first: by market value where priced, otherwise by cost base after the priced ones.
  const sorted = [...holdings].sort((a, b) => {
    if (a.marketValue && b.marketValue)
      return b.marketValue.comparedTo(a.marketValue);
    if (a.marketValue) return -1;
    if (b.marketValue) return 1;
    return b.costBase.comparedTo(a.costBase);
  });
  const multipleAccounts = snapshot.accounts.length > 1;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="mb-1 text-left font-medium">
          Largest holdings
        </caption>
        <thead className="text-muted">
          <tr>
            <th className="py-1 pr-3 font-normal">Security</th>
            <th className="py-1 pr-3 text-right font-normal">Last close</th>
            <th className="py-1 pr-3 text-right font-normal">Value</th>
            <th className="py-1 pr-3 text-right font-normal">Gain</th>
            <th className="py-1 text-right font-normal">Weight</th>
          </tr>
        </thead>
        <tbody>
          {sorted.slice(0, 8).map((h) => {
            const security = snapshot.securities.get(h.securityId);
            return (
              <tr key={`${h.account.id}-${h.securityId}`}>
                <td className="py-1 pr-3">
                  <span className="font-medium">{security?.ticker ?? "?"}</span>{" "}
                  <span className="text-muted">{security?.name}</span>
                  {multipleAccounts && (
                    <span className="block text-xs text-muted">
                      {h.account.name}
                    </span>
                  )}
                </td>
                <td className="py-1 pr-3 text-right tabular-nums">
                  {h.price ? (
                    <>
                      {h.price.close.toString()}{" "}
                      <span className="text-xs text-muted">
                        {h.price.currency}
                      </span>
                      <span className="block text-xs text-muted">
                        {h.price.date}
                      </span>
                    </>
                  ) : (
                    <span className="text-muted">Pending</span>
                  )}
                </td>
                <td className="py-1 pr-3 text-right tabular-nums">
                  {h.marketValue ? (
                    grouped(h.marketValue, 2)
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </td>
                <td
                  className={`py-1 pr-3 text-right tabular-nums ${h.unrealisedGain ? tone(h.unrealisedGain) : ""}`}
                >
                  {h.unrealisedGain ? (
                    grouped(h.unrealisedGain, 2)
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </td>
                <td className="py-1 text-right tabular-nums">
                  {h.weight ? (
                    percent(h.weight).replace("+", "")
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {sorted.length > 8 && (
        <p className="mt-1 text-xs text-muted">
          {sorted.length - 8} more on the Portfolio screen.
        </p>
      )}
      <p className="mt-1 text-xs text-muted">
        Weight is the share of the value of priced holdings in the same account.
      </p>
    </div>
  );
}

function Research({ data }: { data: DashboardData }) {
  const { dueForReview, drafts, recent, unresearchedHoldings } = data.research;
  const link = (e: {
    versionId: string;
    ticker: string;
    versionNumber: number;
  }) => (
    <Link className="hover:underline" href={`/research/${e.versionId}`}>
      <span className="font-medium">{e.ticker}</span> v{e.versionNumber}
    </Link>
  );
  if (recent.length === 0 && drafts.length === 0) {
    return (
      <Card title="Research" headingId="research" wide>
        <Pending>
          No research yet.{" "}
          <Link className="underline" href="/research">
            Import a research file
          </Link>{" "}
          and publish it to see it here, with its review date.
          {unresearchedHoldings.length > 0 &&
            ` ${unresearchedHoldings.length} of your holdings have no research.`}
        </Pending>
      </Card>
    );
  }
  return (
    <Card title="Research" headingId="research" wide>
      <div className="flex flex-col gap-4 text-sm">
        {dueForReview.length > 0 && (
          <div>
            <h3 className="mb-1 font-medium">Due for review</h3>
            <ul className="flex flex-col gap-1">
              {dueForReview.map((e) => (
                <li key={e.versionId}>
                  {link(e)}{" "}
                  <span className="text-amber-700 dark:text-amber-400">
                    review due {e.reviewDueOn}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {drafts.length > 0 && (
          <div>
            <h3 className="mb-1 font-medium">Drafts to review and publish</h3>
            <ul className="flex flex-col gap-1">
              {drafts.slice(0, 5).map((e) => (
                <li key={e.versionId}>
                  {link(e)} <span className="text-muted">as of {e.asOf}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {recent.length > 0 && (
          <div>
            <h3 className="mb-1 font-medium">Recently published</h3>
            <ul className="flex flex-col gap-2">
              {recent.slice(0, 5).map((e) => (
                <li key={e.versionId}>
                  {link(e)}{" "}
                  <span className="text-muted">
                    as of {e.asOf}
                    {e.reviewDueOn && ` · review ${e.reviewDueOn}`}
                  </span>
                  <span className="line-clamp-2 block text-muted">
                    {e.summary}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {unresearchedHoldings.length > 0 && (
          <p className="text-muted">
            {unresearchedHoldings.length} holding
            {unresearchedHoldings.length === 1 ? " has" : "s have"} no published
            research.
          </p>
        )}
        <Link className="underline" href="/research">
          Open Research
        </Link>
      </div>
    </Card>
  );
}

const ACTION_LABELS = {
  buy_candidate: "Buy candidate",
  wait_for_price: "Good company, wait for a better price",
  special_situation: "Special situation",
  not_now: "Not now",
  insufficient_evidence: "Not enough evidence",
} as const;

const BEAR_VERDICTS = {
  strong: "strong",
  moderate: "moderate",
  weak: "weak",
  insufficient_evidence: "not enough evidence",
} as const;

/** The opportunity card (D-041 Phase 1): top companies by opportunity score with the case against each. */
function TopOpportunities({ data }: { data: DashboardData }) {
  const { cards, more, notEnoughEvidence } = data.opportunities;
  if (cards.length === 0 && notEnoughEvidence.length === 0) {
    return (
      <Card title="Top opportunities" headingId="top-opportunities">
        <Pending>
          No company has an opportunity score yet. Score one from its page in{" "}
          <Link className="underline" href="/research">
            Research
          </Link>{" "}
          and the best ones will be ranked here.
        </Pending>
      </Card>
    );
  }
  return (
    <Card title="Top opportunities" headingId="top-opportunities" wide>
      {cards.length === 0 ? (
        <Pending>
          No company has enough evidence for an opportunity score yet.
        </Pending>
      ) : (
        <ol className="flex flex-col gap-4 text-sm">
          {cards.map((c, i) => (
            <li
              key={c.securityId}
              aria-label={`${i + 1}. ${c.ticker}`}
              className="border-t border-border pt-3 first:border-t-0 first:pt-0"
            >
              <div className="flex flex-wrap items-baseline gap-x-3">
                <Link
                  className="font-medium hover:underline"
                  href={`/research/security/${c.securityId}#scores`}
                >
                  {i + 1}. {c.ticker}
                </Link>
                <span className="text-muted">{c.name}</span>
              </div>
              <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                <dt className="text-muted">Opportunity</dt>
                <dd className="tabular-nums">
                  {c.score.toFixed(1)}/100 (range {c.range.low.toFixed(0)}–
                  {c.range.high.toFixed(0)}){c.capped && " after a hard rule"}
                  {c.action && <> · {ACTION_LABELS[c.action]}</>}
                </dd>
                <dt className="text-muted">Quality</dt>
                <dd className="tabular-nums">
                  {c.quality
                    ? c.quality.total
                      ? `${c.quality.total.toFixed(1)}/100, confidence ${c.quality.grade}`
                      : `not enough evidence (confidence ${c.quality.grade})`
                    : "Not scored yet"}
                </dd>
                <dt className="text-muted">Risk</dt>
                <dd>
                  {c.risk
                    ? riskWords(c.risk)
                    : "Not rated: under a month of prices stored"}
                </dd>
                <dt className="text-muted">Confidence</dt>
                <dd>
                  {c.confidence} · scored {c.asOf}
                </dd>
                <dt className="text-muted">Why</dt>
                <dd>
                  <ul className="list-disc pl-4">
                    {c.reasons.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                </dd>
                <dt className="text-muted">Bear case</dt>
                <dd>
                  {c.bearCase ? (
                    <>
                      {c.bearCase.summary}{" "}
                      <span className="text-xs text-muted">
                        (v{c.bearCase.versionNumber}, judged{" "}
                        {BEAR_VERDICTS[c.bearCase.verdict]})
                      </span>
                    </>
                  ) : (
                    <span className="text-muted">No published bear case</span>
                  )}
                  {c.bearValue && (
                    <span className="block text-xs text-muted tabular-nums">
                      Bear-case value {c.bearValue.bearValue.toFixed(2)}{" "}
                      {c.bearValue.currency} (valuation v
                      {c.bearValue.versionNumber})
                    </span>
                  )}
                </dd>
                <dt className="text-muted">Proven wrong if</dt>
                <dd>
                  {c.provenWrong.length === 0 ? (
                    <span className="text-muted">
                      Not written yet: answer &quot;What would invalidate
                      it&quot; on the idea card or add kill criteria to the
                      thesis
                    </span>
                  ) : (
                    <ul className="list-disc pl-4">
                      {c.provenWrong.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  )}
                </dd>
              </dl>
            </li>
          ))}
        </ol>
      )}
      {more > 0 && (
        <p className="mt-2 text-xs text-muted">
          {more} more scored companies are not shown.
        </p>
      )}
      {notEnoughEvidence.length > 0 && (
        <p className="mt-2 text-xs text-muted">
          Not enough evidence to score:{" "}
          {notEnoughEvidence.map((n) => n.ticker).join(", ")}.
        </p>
      )}
      <p className="mt-2 text-xs text-muted">
        Ranked by opportunity score after hard rules. Scores are a guide for
        research, not advice.
      </p>
    </Card>
  );
}

function ValuationGaps({ data }: { data: DashboardData }) {
  const { gaps } = data;
  if (gaps.length === 0) {
    return (
      <Card title="Valuation gaps" headingId="valuation-gaps">
        <Pending>
          No valuations saved yet.{" "}
          <Link className="underline" href="/valuation">
            Value a company
          </Link>{" "}
          and its price against intrinsic value will show here.
        </Pending>
      </Card>
    );
  }
  return (
    <Card title="Valuation gaps" headingId="valuation-gaps" wide>
      <div className="overflow-x-auto text-sm">
        <table className="w-full text-left">
          <caption className="sr-only">
            Latest close against saved intrinsic value per share
          </caption>
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-3 font-normal">Security</th>
              <th className="py-1 pr-3 text-right font-normal">Price</th>
              <th className="py-1 pr-3 text-right font-normal">Value</th>
              <th className="py-1 text-right font-normal">Margin of safety</th>
            </tr>
          </thead>
          <tbody>
            {gaps.slice(0, 8).map((g) => (
              <tr key={g.securityId}>
                <td className="py-1 pr-3">
                  <Link
                    className="font-medium hover:underline"
                    href={`/valuation?version=${g.valuation.versionId}`}
                  >
                    {g.ticker}
                  </Link>
                  <span className="block text-xs text-muted">
                    {[
                      g.held && "held",
                      g.watched && "watched",
                      `v${g.valuation.versionNumber} as of ${g.valuation.asOf}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </td>
                <td className="py-1 pr-3 text-right tabular-nums">
                  {g.price ? (
                    g.price.close.toString()
                  ) : (
                    <span className="text-muted">Pending</span>
                  )}
                </td>
                <td className="py-1 pr-3 text-right tabular-nums">
                  {g.valuation.valuePerShare.toFixed(2)}{" "}
                  <span className="text-xs text-muted">
                    {g.valuation.currency}
                  </span>
                  <span className="block text-xs text-muted">
                    {g.valuation.low.toFixed(2)}–{g.valuation.high.toFixed(2)}
                  </span>
                </td>
                <td
                  className={`py-1 text-right tabular-nums ${g.assessment ? tone(g.assessment.marginOfSafety) : ""}`}
                >
                  {g.assessment ? (
                    percent(g.assessment.marginOfSafety)
                  ) : (
                    <span className="text-xs text-muted">{g.pending}</span>
                  )}
                  {g.withinRange === false &&
                    g.assessment &&
                    g.assessment.marginOfSafety.isPositive() && (
                      <span className="block text-xs">below the low case</span>
                    )}
                  {g.withinRange === false &&
                    g.assessment &&
                    g.assessment.marginOfSafety.isNegative() && (
                      <span className="block text-xs">above the high case</span>
                    )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {gaps.length > 8 && (
          <p className="mt-1 text-xs text-muted">
            {gaps.length - 8} more on the Valuation screen.
          </p>
        )}
        <p className="mt-1 text-xs text-muted">
          Margin of safety is (value − price) ÷ value, using the base case of
          each security&apos;s latest valuation.
        </p>
      </div>
    </Card>
  );
}

function WatchlistMoves({ data }: { data: DashboardData }) {
  return (
    <Card title="Watchlist moves" headingId="watchlist-moves" wide>
      {data.watchlistCount === 0 ? (
        <Pending>
          No watchlists yet.{" "}
          <Link className="underline" href="/watchlists">
            Create one
          </Link>{" "}
          to follow companies you do not own.
        </Pending>
      ) : data.moves.length === 0 ? (
        <Pending>Your watchlists are empty.</Pending>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">
              Watchlist moves since each security was added
            </caption>
            <thead className="text-muted">
              <tr>
                <th className="py-1 pr-3 font-normal">Security</th>
                <th className="py-1 pr-3 font-normal">Watchlist</th>
                <th className="py-1 pr-3 text-right font-normal">Last close</th>
                <th className="py-1 text-right font-normal">Since added</th>
              </tr>
            </thead>
            <tbody>
              {data.moves.slice(0, 8).map((m) => (
                <tr key={m.itemId}>
                  <td className="py-1 pr-3">
                    <span className="font-medium">{m.ticker}</span>{" "}
                    <span className="text-muted">{m.name}</span>
                  </td>
                  <td className="py-1 pr-3">{m.watchlistName}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">
                    {m.latest ? (
                      <>
                        {m.latest.close.toString()}{" "}
                        <span className="text-xs text-muted">
                          {m.latest.currency}
                        </span>
                        <span className="block text-xs text-muted">
                          {m.latest.date}
                        </span>
                      </>
                    ) : (
                      <span className="text-muted">Pending</span>
                    )}
                  </td>
                  <td
                    className={`py-1 text-right tabular-nums ${m.sinceAdded ? tone(m.sinceAdded) : ""}`}
                  >
                    {m.sinceAdded ? (
                      percent(m.sinceAdded)
                    ) : (
                      <span className="text-xs text-muted">{m.pending}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.moves.length > 8 && (
            <p className="mt-1 text-xs text-muted">
              {data.moves.length - 8} more on the Watchlists screen.
            </p>
          )}
          <Link
            className="mt-2 inline-block text-sm underline"
            href="/watchlists"
          >
            Open Watchlists
          </Link>
        </div>
      )}
    </Card>
  );
}

const LEVEL_TEXT: Record<PolicyRuleLevel, string> = {
  over: "Over",
  unknown: "Unknown",
  near: "Close",
  within: "OK",
};
const LEVEL_CLASS: Record<PolicyRuleLevel, string> = {
  over: "text-red-600 dark:text-red-400",
  unknown: "text-muted",
  near: "text-amber-600",
  within: "text-green-700 dark:text-green-400",
};

/** Investment policy limits against today's holdings, worst first (issue #236). */
function PortfolioRulesCard({ data }: { data: DashboardData }) {
  const { rules } = data;
  const link = (
    <Link className="underline" href="/portfolio/policy">
      investment policy
    </Link>
  );
  if (rules.status === "no-accounts") {
    return (
      <Card title="Portfolio rules" headingId="portfolio-rules">
        <Pending>
          No accounts with working holdings yet, so nothing to check against
          your {link}.
        </Pending>
      </Card>
    );
  }
  if (rules.status === "mixed-currencies") {
    return (
      <Card title="Portfolio rules" headingId="portfolio-rules">
        <Pending>
          Your accounts use different base currencies (
          {rules.currencies.join(", ")}), which the policy check does not
          combine yet.
        </Pending>
      </Card>
    );
  }
  return (
    <Card title="Portfolio rules" headingId="portfolio-rules">
      {rules.rules.length === 0 ? (
        <p className="text-sm text-muted">
          The {link} sets no position, sector or speculative limits, or nothing
          is priced yet.
        </p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {rules.rules.map((r) => (
            <li key={r.result.rule} className="flex gap-2">
              <span
                className={`w-16 shrink-0 font-medium ${LEVEL_CLASS[r.level]}`}
              >
                {LEVEL_TEXT[r.level]}
              </span>
              <span>{ruleText(r)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-muted">
        Checked against{" "}
        {rules.suggested
          ? "Orion's suggested policy (not saved yet)"
          : `your policy, version ${rules.policy.versionNumber}`}
        . &quot;Close&quot; means within {NEAR_LIMIT_POINTS.toString()} points
        of a limit. Change the limits in your {link}.
        {rules.unpriced.length > 0
          ? ` Left out for lack of a recent price: ${rules.unpriced.join(", ")}.`
          : ""}
      </p>
    </Card>
  );
}

function Card({
  title,
  headingId,
  wide = false,
  children,
}: {
  title: string;
  headingId: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={headingId}
      className={`rounded-lg border border-border p-4 ${wide ? "md:col-span-2" : ""}`}
    >
      <h2 id={headingId} className="mb-3 text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1 text-lg font-semibold tabular-nums">{children}</dd>
    </div>
  );
}

function Pending({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-md bg-surface px-3 py-2 text-sm text-muted">
      {children}
    </p>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="mt-8 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted">
      {children}
    </p>
  );
}
