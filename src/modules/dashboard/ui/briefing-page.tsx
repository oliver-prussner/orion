import Link from "next/link";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { loadWeeklyBriefing } from "@/core/briefing/load";
import type { BriefingMove, WeeklyBriefing } from "@/core/briefing/weekly";
import { Decimal, dateInTimeZone, signedDollars } from "@/core/finance";
import { readableSignal } from "@/core/research/signal-text";
import { companyHref, fitHref } from "@/lib/company-links";
import { datesInWords, shortDate } from "@/lib/ui/dates";
import { Disclosure } from "@/lib/ui/disclosure";
import { Folded } from "@/lib/ui/folded";
import { Empty, Fold, Halves, LinkRow, List, PageTitle, Row, Section, Tag } from "@/lib/ui/kit";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { grouped, percent, tone } from "./format";
import { NewFinds } from "./new-finds";
import { PicksTrackRecord } from "./picks-track-record";
import { WaitForLine } from "./wait-for-line";

/** Weekly briefing (issue #200, free part): the last seven days for what ollie holds and watches, from stored data. */
export function BriefingPage() {
  return (
    <section className="page">
      <PageTitle title="Weekly briefing" back={{ href: "/more", label: "More" }} />
      <Suspense fallback={<LoadingScreen parts={[2, 5, 4]} />}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) {
    return (
      <div className="mt-6">
        <Empty>{ctx.message}</Empty>
      </div>
    );
  }
  const { db, user } = ctx;
  return <Briefing b={await loadWeeklyBriefing(db, user.id, dateInTimeZone(new Date(), "Australia/Sydney"))} />;
}

function Briefing({ b }: { b: WeeklyBriefing }) {
  const [first, ...rest] = b.headlines;
  return (
    <>
      <p className="mt-0.5 text-[0.9375rem] text-muted">
        {shortDate(b.from, b.to)} to {shortDate(b.to)}, for the companies you own or watch
      </p>
      <ul aria-label="Headlines" className="mt-4 flex flex-col gap-2.5">
        <li className="text-lg leading-snug font-medium">{first}</li>
        {rest.map((h) => (
          <li key={h} className="border-t border-border pt-2.5 text-[0.9375rem] leading-snug">
            {h}
          </li>
        ))}
      </ul>
      <Halves>
        <>
          <Reasons b={b} />
          <Moves moves={b.moves} />
          <News b={b} />
          <ComingUp b={b} />
        </>
        <>
          {b.picks && <Picks picks={b.picks} newFinds={b.newFinds ?? []} />}
          <NewSince b={b} />
          <Risk risk={b.risk} />
          <Reviews b={b} />
          <Ideas b={b} />
          <Quiet b={b} />
          {b.picksTrackRecord && (
            <div className="card px-4 pb-4">
              <PicksTrackRecord record={b.picksTrackRecord} heading="h2" />
            </div>
          )}
        </>
      </Halves>
      <p className="mt-7 max-w-prose text-sm text-muted">Built from what Orion has stored. Claude can read the same briefing in your chats and draft comments on it for you to check.</p>
    </>
  );
}

function Reasons({ b }: { b: WeeklyBriefing }) {
  if (b.theses.length === 0) return null;
  return (
    <Section title="Your reasons for owning">
        <List label="Your reasons for owning">
          {b.theses.map((t) => (
            <LinkRow
              key={t.securityId}
              href={companyHref(t.securityId, "thesis")}
              tag={<Tag tone={t.health === "broken" ? "attention" : "plain"}>{t.health === "broken" ? "Failed" : "Watch"}</Tag>}
              title={t.code}
              detail={datesInWords(t.detail, b.to)}
            />
          ))}
        </List>
    </Section>
  );
}

/** A bar from the middle: right for a rise, left for a fall. The figure beside it says the same thing. */
function MoveBar({ share, up }: { share: number; up: boolean }) {
  return (
    <span aria-hidden className="relative mt-2 block h-1 rounded-full bg-surface">
      <span data-motion={up ? "grow" : "grow-left"} className={`absolute inset-y-0 rounded-full ${up ? "left-1/2 bg-positive" : "right-1/2 bg-negative"}`} style={{ width: `${share * 50}%` }} />
      <span className="absolute -inset-y-0.5 left-1/2 w-px bg-border-strong" />
    </span>
  );
}

function Moves({ moves }: { moves: readonly BriefingMove[] }) {
  // Biggest first, so the first one sets the scale for every bar.
  const change = (m: BriefingMove) => new Decimal(m.changePercent).div(100);
  const most = moves[0] ? change(moves[0]).abs() : null;
  return (
    <Section title="Price moves">
      {moves.length === 0 || !most ? (
        <Empty>No prices stored for the week yet.</Empty>
      ) : (
        <>
          <Folded
            label="Price moves"
            shown={6}
            items={moves.map((m) => {
              const c = change(m);
              return (
                <LinkRow
                  key={m.securityId}
                  href={companyHref(m.securityId)}
                  title={
                    <>
                      {m.code} {m.held && <span className="text-[0.84375rem] font-normal text-muted">you own it</span>}
                    </>
                  }
                  detail={
                    <>
                      {new Decimal(m.from.close).toFixed(2)} to {new Decimal(m.to.close).toFixed(2)} {m.currency}
                      <MoveBar share={most.isZero() ? 0 : c.abs().div(most).toNumber()} up={!c.isNegative()} />
                    </>
                  }
                  right={<span className={`figure inline-block w-[4.5rem] ${tone(c)}`}>{percent(c)}</span>}
                />
              );
            })}
          />
          <p className="mt-2 px-1 text-[0.84375rem] text-muted">Everything you own, and watched companies that moved 5% or more. Dividends are not counted.</p>
        </>
      )}
    </Section>
  );
}

function News({ b }: { b: WeeklyBriefing }) {
  if (b.events.length === 0) return null;
  return (
    <Section title="News and filings">
        <Folded
          label="News and filings"
          shown={6}
          items={b.events.map((e) => (
            <Row
              key={e.id}
              tag={e.material ? <Tag tone="info">Big</Tag> : undefined}
              title={
                e.url ? (
                  <a href={e.url} rel="noreferrer" target="_blank" className="hover:underline">
                    {e.title}
                    <span aria-hidden className="text-muted"> ↗</span>
                    <span className="sr-only"> (opens another site)</span>
                  </a>
                ) : (
                  e.title
                )
              }
              detail={`${e.codes} · ${shortDate(e.occurredOn, b.to)}${e.touchesThesis ? " · check it against your reasons" : ""}`}
            />
          ))}
        />
    </Section>
  );
}

function ComingUp({ b }: { b: WeeklyBriefing }) {
  if (b.upcoming.length === 0) return null;
  return (
    <Section title="Coming up next week">
        <List label="Dates in the next seven days">
          {b.upcoming.map((u) => (
            <Row
              key={u.id}
              tag={<Tag>{shortDate(u.date, b.to)}</Tag>}
              title={`${u.code}: ${u.title}`}
              detail={
                <>
                  {u.confirmed ? "" : "Expected, not confirmed. "}
                  {u.watch.length > 0 && `Watch: ${u.watch.join("; ")}. `}
                  {u.source}
                </>
              }
            />
          ))}
        </List>
    </Section>
  );
}

function NewSince({ b }: { b: WeeklyBriefing }) {
  if (b.sinceLastLooked.length === 0) return null;
  return (
    <Section title="New since you last looked">
        <Folded
          label="New since you last looked"
          shown={4}
          items={b.sinceLastLooked.map((s) => (
            <li key={s.securityId} className="text-[0.9375rem]">
              <Disclosure
                summary={
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{s.code}</span>
                      <span className="block text-[0.84375rem] text-muted">
                        {s.counts}
                        {s.seenOn ? ` since ${shortDate(s.seenOn, b.to)}` : " this week"}
                      </span>
                    </span>
                    <span className="figure shrink-0 font-semibold">{s.total} new</span>
                  </>
                }
              >
                <ul className="flex flex-col gap-2.5 text-sm">
                  {s.highlights.map((h, n) => (
                    <li key={n}>
                      {h.title}
                      <span className="block text-muted">
                        {shortDate(h.date, b.to)} · {h.label} · {h.source}
                      </span>
                    </li>
                  ))}
                </ul>
                <Link href={companyHref(s.securityId, "what-changed")} className="mt-1 inline-flex min-h-11 items-center font-semibold text-accent">
                  See everything on {s.code}
                </Link>
              </Disclosure>
            </li>
          ))}
        />
    </Section>
  );
}

function Risk({ risk }: { risk: WeeklyBriefing["risk"] }) {
  return (
    <Section title="If things go wrong">
      {!risk ? (
        <Empty>Orion needs prices for your holdings before it can test them.</Empty>
      ) : (
        <List label="Portfolio risk">
          {risk.worst ? (
            <LinkRow
              href="/portfolio/stress-test"
              title={risk.worst.name}
              detail={`The worst case tested${risk.worst.drivers.length > 0 ? `. Mostly from ${risk.worst.drivers.map((d) => `${d.code} (${d.sharePercent}%)`).join(", ")}` : ""}`}
              right={<span className="figure text-negative">{percent(new Decimal(risk.worst.changePercent).div(100))}</span>}
              rightDetail={risk.currency === "AUD" ? signedDollars(new Decimal(risk.worst.change)) : `${grouped(new Decimal(risk.worst.change), 0).replace("-", "−")} ${risk.currency}`}
            />
          ) : (
            <LinkRow href="/portfolio/stress-test" title="No tested case lowers your portfolio" detail="Open the stress test" />
          )}
          <Row
            title={risk.movesTogether.length > 0 ? "Moving together" : "Nothing moves closely together"}
            detail={risk.movesTogether.length > 0 ? `${risk.movesTogether.map((g) => g.join(" + ")).join("; ")}. A bad day for one is likely a bad day for the others.` : "Based on the last year of prices."}
          />
        </List>
      )}
    </Section>
  );
}

function Reviews({ b }: { b: WeeklyBriefing }) {
  if (b.reviewsDue.length === 0) return null;
  return (
    <Section title="Research to look at again">
        <List label="Research to look at again">
          {b.reviewsDue.map((r) => (
            <LinkRow key={r.securityId} href={companyHref(r.securityId, "research")} title={r.code} detail={`Due ${shortDate(r.dueOn, b.to)}`} />
          ))}
        </List>
    </Section>
  );
}

/** The parts with nothing in them this week, in one place instead of an empty card each. */
function Quiet({ b }: { b: WeeklyBriefing }) {
  const quiet = [
    b.theses.length === 0 && "None of the reasons you wrote down has failed",
    b.events.length === 0 && "No news on your companies",
    b.upcoming.length === 0 && "No dates in the next seven days",
    b.sinceLastLooked.length === 0 && "Nothing new since you last looked",
    b.reviewsDue.length === 0 && "No research due for another look",
    noIdeas(b) && "No ideas in progress",
  ].filter((q) => q !== false);
  if (quiet.length === 0) return null;
  return (
    <Section title="Nothing to do here">
      <ul aria-label="Nothing to do here" className="flex flex-col gap-1.5 text-[0.9375rem] text-muted">
        {quiet.map((q) => (
          <li key={q}>{q}.</li>
        ))}
      </ul>
      {noIdeas(b) && (
        <Link className="inline-flex min-h-11 items-center font-semibold text-accent" href="/research/discover">
          Find ideas
        </Link>
      )}
    </Section>
  );
}

const noIdeas = (b: WeeklyBriefing) => Object.keys(b.ideas.open).length === 0 && b.ideas.recent.length === 0;

function Ideas({ b }: { b: WeeklyBriefing }) {
  if (noIdeas(b)) return null;
  const open = Object.entries(b.ideas.open);
  return (
    <Section title="Ideas in progress">
        <div className="flex flex-col gap-2">
          {open.length > 0 && (
            <dl className="card grid grid-cols-2 gap-4 p-4">
              {open.map(([stage, n]) => (
                <div key={stage}>
                  <dt className="text-sm text-muted">{stage}</dt>
                  <dd className="figure-lg text-xl font-semibold">{n}</dd>
                </div>
              ))}
            </dl>
          )}
          {b.ideas.recent.length > 0 && (
            <Folded
              label="Idea steps this week"
              shown={3}
              items={b.ideas.recent.map((i) => (
                <LinkRow key={`${i.code}-${i.on}-${i.stage}`} href={companyHref(i.securityId)} title={i.name} detail={i.reason && datesInWords(readableSignal(i.reason), b.to)} right={<span className="text-sm">{i.stage}</span>} rightDetail={shortDate(i.on, b.to)} />
              ))}
            />
          )}
        </div>
    </Section>
  );
}

const FOLLOWED = { held: "you own it", watched: "you watch it", found: "found by Orion" } as const;

function Picks({ picks, newFinds }: { picks: NonNullable<WeeklyBriefing["picks"]>; newFinds: NonNullable<WeeklyBriefing["newFinds"]> }) {
  return (
    <Section title="Orion's picks">
      {picks.items.length === 0 && !picks.waitFor ? (
        <Empty>No picks yet. Orion picks the best companies once some have scores.</Empty>
      ) : picks.items.length === 0 ? (
        <Empty>
          <strong className="text-foreground">No strong ideas this week.</strong> None of your saved scores is good enough at today&rsquo;s price. Waiting is a decision too.
          {picks.waitFor && <WaitForLine {...picks.waitFor} />}
        </Empty>
      ) : (
        <ol aria-label="Orion's picks" className="flex flex-col gap-2">
          {picks.items.map((p, i) => (
            <li key={p.securityId}>
              <Fold summary={`${i + 1}. ${p.code}, ${p.opportunityScore} out of 100`}>
                <p className="text-muted">
                  {p.name}, {FOLLOWED[p.followed]}
                </p>
                <dl className="mt-3 flex flex-col gap-2.5">
                  <Fact label="Price">
                    {p.buyBelow ? `Buy below ${p.buyBelow}` : "No buy price yet: it needs a valuation"}
                    {p.price && `, now ${p.price}`}
                    {p.atOrBelowBuyBelow === true && <span className="text-positive"> (at your price)</span>}
                    {p.atOrBelowBuyBelow === false && " (wait)"}
                  </Fact>
                  <Fact label="Why">{p.topReason}</Fact>
                  <Fact label="Against">{p.bearCase ?? "No case against has been accepted"}</Fact>
                  <Fact label="Proven wrong if">{p.provenWrongIf ?? "Not written yet"}</Fact>
                  <Fact label="How sure">
                    Confidence {p.confidence}, risk {p.riskRating === null ? "not rated" : `${p.riskRating} out of 5`}
                  </Fact>
                  {p.fitWarnings.length > 0 && <Fact label="In your portfolio">{p.fitWarnings.join(" ")}</Fact>}
                </dl>
                <Link href={companyHref(p.securityId, "scores")} className="mt-2 inline-flex min-h-11 items-center font-semibold text-accent">
                  Open {p.code}
                </Link>
                {fitHref(p.exchange, p.code) && (
                  <Link href={fitHref(p.exchange, p.code)!} className="mt-2 ml-5 inline-flex min-h-11 items-center font-semibold text-accent">
                    What if I buy this?
                  </Link>
                )}
              </Fold>
            </li>
          ))}
        </ol>
      )}
      <NewFinds finds={newFinds} />
      <p className="mt-2 px-1 text-[0.84375rem] text-muted">A guide for research, not advice. A pick needs {picks.cutoff} out of 100 or more.</p>
    </Section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
