import Link from "next/link";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { loadWeeklyBriefing } from "@/core/briefing/load";
import type { WeeklyBriefing } from "@/core/briefing/weekly";
import { Decimal, dateInTimeZone } from "@/core/finance";
import { grouped } from "./format";
import { requireUserDb } from "@/core/auth/require-user-db";
import { PicksTrackRecord } from "./picks-track-record";

/** Weekly briefing (issue #200, free part): the last seven days for what ollie holds and watches, from stored data. */
export function BriefingPage() {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm">
        <Link href="/" className="underline">
          Dashboard
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Weekly briefing</h1>
      <p className="mt-2 text-muted">
        The last seven days for the companies you hold or watch: price moves, announcements and filings, theses that need attention, research reviews due and
        your idea pipeline. Built from Orion&rsquo;s stored data only. A weekly Claude session can read the same briefing through the Orion connector and draft
        commentary on it.
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return <p className="mt-8 rounded border border-border p-4 text-sm">{children}</p>;
}

async function Content() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;
  const briefing = await loadWeeklyBriefing(db, user.id, dateInTimeZone(new Date(), "Australia/Sydney"));
  return <Briefing b={briefing} />;
}

function Heading({ children }: { children: ReactNode }) {
  return <h2 className="mb-2 text-lg font-semibold">{children}</h2>;
}

function Briefing({ b }: { b: WeeklyBriefing }) {
  const cell = "py-1 pr-3";
  return (
    <div className="mt-8 flex flex-col gap-8">
      <div>
        <p className="text-sm text-muted">
          {b.from} to {b.to}
        </p>
        <ul className="mt-2 list-disc pl-5" aria-label="Headlines">
          {b.headlines.map((h) => (
            <li key={h}>{h}</li>
          ))}
        </ul>
      </div>

      {b.picks && <Picks picks={b.picks} />}
      {b.picksTrackRecord && <PicksTrackRecord record={b.picksTrackRecord} heading="h2" />}

      <div>
        <Heading>Theses that need attention</Heading>
        {b.theses.length === 0 ? (
          <p className="text-sm text-muted">None: every thesis with pillars is intact.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {b.theses.map((t) => (
              <li key={t.securityId}>
                <Link href={`/research/security/${t.securityId}`} className="font-medium underline">
                  {t.code}
                </Link>{" "}
                <span className={t.health === "broken" ? "text-red-600 dark:text-red-400" : undefined}>{t.health === "broken" ? "Broken" : "On watch"}</span>: {t.detail}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <Heading>Announcements and filings</Heading>
        {b.events.length === 0 ? (
          <p className="text-sm text-muted">Nothing recorded this week for your companies.</p>
        ) : (
          <table className="w-full text-left text-sm" aria-label="Events this week">
            <thead className="text-muted">
              <tr>
                <th className={`${cell} font-medium`}>Date</th>
                <th className={`${cell} font-medium`}>Security</th>
                <th className={`${cell} font-medium`}>Headline</th>
              </tr>
            </thead>
            <tbody>
              {b.events.map((e) => (
                <tr key={e.id} className="border-t border-border">
                  <td className={cell}>{e.occurredOn}</td>
                  <td className={cell}>{e.codes}</td>
                  <td className={cell}>
                    {e.url ? (
                      <a href={e.url} className="underline" rel="noreferrer" target="_blank">
                        {e.title}
                      </a>
                    ) : (
                      e.title
                    )}
                    {e.material && <span className="ml-2 font-medium">(material)</span>}
                    {e.touchesThesis && <span className="ml-2 text-muted">(has a thesis)</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div>
        <Heading>Price moves</Heading>
        <p className="mb-2 text-sm text-muted">Every holding, and watched companies that moved 5% or more. Price only, no dividends.</p>
        {b.moves.length === 0 ? (
          <p className="text-sm text-muted">No stored prices for the week.</p>
        ) : (
          <table className="w-full text-left text-sm" aria-label="Price moves">
            <thead className="text-muted">
              <tr>
                <th className={`${cell} font-medium`}>Security</th>
                <th className={`${cell} font-medium`}>From</th>
                <th className={`${cell} font-medium`}>To</th>
                <th className={`${cell} font-medium`}>Change</th>
              </tr>
            </thead>
            <tbody>
              {b.moves.map((m) => (
                <tr key={m.securityId} className="border-t border-border">
                  <td className={cell}>
                    {m.code}
                    {m.held ? " (held)" : ""}
                  </td>
                  <td className={cell}>
                    {m.currency} {m.from.close} on {m.from.date}
                  </td>
                  <td className={cell}>
                    {m.currency} {m.to.close} on {m.to.date}
                  </td>
                  <td className={cell}>{m.changePercent}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div>
        <Heading>New since you last looked</Heading>
        {b.sinceLastLooked.length === 0 ? (
          <p className="text-sm text-muted">Nothing new on the companies you hold or watch.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm" aria-label="New since you last looked">
            {b.sinceLastLooked.map((s) => (
              <li key={s.securityId}>
                <Link href={`/research/security/${s.securityId}#what-changed`} className="font-medium underline">
                  {s.code}
                </Link>
                : {s.total} new ({s.counts}){s.seenOn ? ` since ${s.seenOn}` : " this week"}.
                <ul className="list-disc pl-5">
                  {s.highlights.map((h, n) => (
                    <li key={n}>
                      {h.date}: {h.title} <span className="text-muted">({h.label}; {h.source})</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <Heading>Portfolio risk</Heading>
        {!b.risk ? (
          <p className="text-sm text-muted">No priced holdings to stress test.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm" aria-label="Portfolio risk">
            <li>
              {b.risk.worst
                ? `Hardest-hitting scenario: ${b.risk.worst.name}, ${b.risk.worst.changePercent}% (${grouped(new Decimal(b.risk.worst.change), 2)} ${b.risk.currency})${b.risk.worst.drivers.length > 0 ? `, mostly from ${b.risk.worst.drivers.map((d) => `${d.code} (${d.sharePercent}%)`).join(", ")}` : ""}.`
                : "None of the targeted scenarios lowers the portfolio's value."}
            </li>
            <li>
              {b.risk.movesTogether.length > 0
                ? `Moving together over the last year: ${b.risk.movesTogether.map((g) => g.join(" + ")).join("; ")}.`
                : "No pair of holdings moved closely together over the last year."}
            </li>
            <li>
              <Link href="/portfolio/stress-test" className="underline">
                Stress test
              </Link>
            </li>
          </ul>
        )}
      </div>

      <div>
        <Heading>Coming up next week</Heading>
        {b.upcoming.length === 0 ? (
          <p className="text-sm text-muted">Nothing on the calendar for the next seven days.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm" aria-label="Dates in the next seven days">
            {b.upcoming.map((u) => (
              <li key={u.id}>
                <span className="tabular-nums">{u.date}</span> <span className="font-medium">{u.code}</span>: {u.title}. <span className="text-muted">{u.source}</span>
                {u.watch.length > 0 && <span className="block">Watch: {u.watch.join("; ")}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <Heading>Research reviews due</Heading>
        {b.reviewsDue.length === 0 ? (
          <p className="text-sm text-muted">None due.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {b.reviewsDue.map((r) => (
              <li key={r.securityId}>
                <Link href={`/research/security/${r.securityId}`} className="underline">
                  {r.code}
                </Link>{" "}
                due {r.dueOn}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <Heading>Idea pipeline</Heading>
        <p className="text-sm">
          Open:{" "}
          {Object.keys(b.ideas.open).length === 0
            ? "none"
            : Object.entries(b.ideas.open)
                .map(([stage, n]) => `${n} ${stage.toLowerCase()}`)
                .join(", ")}
          .
        </p>
        {b.ideas.recent.length > 0 && (
          <ul className="mt-2 flex flex-col gap-1 text-sm" aria-label="Idea steps this week">
            {b.ideas.recent.map((i) => (
              <li key={`${i.code}-${i.on}-${i.stage}`}>
                {i.code}: {i.stage} on {i.on}. {i.reason}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

const FOLLOWED = { held: "held", watched: "watched", found: "found by Orion" } as const;

function Picks({ picks }: { picks: NonNullable<WeeklyBriefing["picks"]> }) {
  return (
    <div>
      <Heading>Orion&rsquo;s picks</Heading>
      {picks.items.length === 0 ? (
        <p className="text-sm">
          <strong>No strong ideas this week.</strong> No company scores at least {picks.cutoff} for opportunity with a buy or special-situation verdict.
        </p>
      ) : (
        <ol aria-label="Orion's picks" className="flex flex-col gap-3 text-sm">
          {picks.items.map((p, i) => (
            <li key={p.securityId}>
              <Link href={`/research/security/${p.securityId}#scores`} className="font-medium underline">
                {i + 1}. {p.code}
              </Link>{" "}
              <span className="text-muted">
                {p.name} · {FOLLOWED[p.followed]}
              </span>
              <span className="block">
                Opportunity {p.opportunityScore}/100, confidence {p.confidence}, risk {p.riskRating === null ? "not rated" : `${p.riskRating}/5`}. Buy below{" "}
                {p.buyBelow ?? "not set (needs a valuation and a required return)"}
                {p.price && `; now ${p.price}`}
                {p.atOrBelowBuyBelow === true && " (at or below)"}
                {p.atOrBelowBuyBelow === false && " (above: wait)"}.
              </span>
              <span className="block">Why: {p.topReason}</span>
              <span className="block">Against: {p.bearCase ?? "no published bear case"}</span>
              <span className="block">Proven wrong if: {p.provenWrongIf ?? "not written yet"}</span>
              {p.fitWarnings.length > 0 && <span className="block">Fit: {p.fitWarnings.join(" ")}</span>}
            </li>
          ))}
        </ol>
      )}
      <p className="mt-1 text-xs text-muted">From the same ranking as the Dashboard&rsquo;s picks. Scores are a guide for research, not advice.</p>
    </div>
  );
}
