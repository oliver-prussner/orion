import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { inboxRepository } from "@/core/db/repositories/inbox";
import { journalRepository } from "@/core/db/repositories/journal";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { databaseConfigured } from "@/core/db/server";
import { dateInTimeZone, signedDollars, signedPercent, toDecimal, type Decimal, type PlainDate, type PolicyRuleLevel } from "@/core/finance";
import { loadPortfolioRules, loadPortfolioStress, loadStressContext, portfolioChange, portfolioSnapshot, unknownRuleText, type PortfolioChange, type PortfolioDatabase, type PortfolioRule, type PortfolioSnapshot } from "@/core/portfolio";
import { currentThesisStates } from "@/core/theses/current";
import { shortDate } from "@/lib/ui/dates";
import { Empty, HeroValue, LinkRow, List, PageTitle, Section, Tag, type HeroFigure } from "@/lib/ui/kit";
import { NoTrades, nothingTraded } from "./no-trades";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { portfolioModule } from "../index";
import { ownedHoldings, type Owned } from "../services/owned";
import { grouped, Notice } from "./exposure-table";

/** Portfolio: what it is worth, what is in it and whether it is healthy. Trades and returns have their own screens (D-069). */
export function PortfolioPage() {
  return (
    <section className="page">
      <PageTitle
        title={portfolioModule.label}
        action={
          <Link className="btn-primary" href="/portfolio/trades">
            Add trades
          </Link>
        }
      />
      <Suspense fallback={<LoadingScreen parts={["figure", "share", 8]} className="mt-5 flex flex-col gap-7" />}>
        <PortfolioContent />
      </Suspense>
    </section>
  );
}

async function PortfolioContent() {
  // Per-user data: always render at request time, never at build.
  await connection();
  if (!databaseConfigured()) return <Notice>The database is not connected in this environment, so there is nothing to show yet.</Notice>;
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;

  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const [snapshot, waiting] = await Promise.all([portfolioSnapshot(db, user.id, today), inboxRepository(db, user.id).waiting()]);
  const owned = ownedHoldings(snapshot);
  const [weeks, theses] = await Promise.all([
    portfolioChange(db, snapshot, 7),
    currentThesisStates({ journal: journalRepository(db, user.id), checks: thesisChecksRepository(db, user.id) }, [...new Set(owned.flatMap((o) => o.holdings.map((h) => h.securityId)))]),
  ]);
  const broken = new Set([...theses].filter(([, t]) => t.state.health === "broken").map(([id]) => id));
  const failing = snapshot.accounts.filter((a) => a.problem).map((a) => a.account.name);

  return (
    <div className="mt-5 grid grid-cols-1 items-start gap-7 lg:grid-cols-2">
      {(waiting.length > 0 || failing.length > 0) && (
        <div className="lg:col-span-2">
          <List label="To do in your portfolio">
            {failing.length > 0 && <LinkRow href="/portfolio/trades" tag={<Tag tone="attention">Fix</Tag>} title={`A trade in ${failing.join(" and ")} doesn't add up`} detail="Left out of everything below until it is fixed." />}
            {waiting.length > 0 && <LinkRow href="/portfolio/trades" tag={<Tag>Update</Tag>} title={waiting.length === 1 ? "A CommSec trade to add" : `${waiting.length} CommSec trades to add`} detail="They arrived from your Gmail." />}
          </List>
        </div>
      )}
      {snapshot.accounts.length === 0 ? (
        <Empty
          action={
            <Link className="btn-primary" href="/portfolio/trades">
              Add your account
            </Link>
          }
        >
          Nothing here yet. Add your CommSec account and import your trades to see what your shares are worth.
        </Empty>
      ) : owned.length === 0 ? (
        nothingTraded(snapshot) ? (
          <NoTrades hasAccount>Your account is ready. Import your trades from CommSec to see what your shares are worth.</NoTrades>
        ) : (
          <Empty>You don&apos;t hold any shares right now.</Empty>
        )
      ) : (
        <>
          <div className="flex min-w-0 flex-col gap-7">
            <Hero owned={owned} weeks={weeks} asOf={today} />
            {owned.map((o) => (
              <Holdings key={o.currency} o={o} broken={broken} title={owned.length > 1 ? `What you own (${o.currency})` : "What you own"} />
            ))}
          </div>
          <div className="flex min-w-0 flex-col gap-7">
            <Suspense fallback={<p className="text-muted">Checking your portfolio…</p>}>
              <HealthCheck db={db} userId={user.id} today={today} snapshot={snapshot} />
            </Suspense>
            <Tools />
          </div>
        </>
      )}
    </div>
  );
}

function figure(amount: Decimal, fraction: Decimal | null): Pick<HeroFigure, "text" | "detail" | "tone"> {
  return { text: signedDollars(amount), detail: fraction && signedPercent(fraction), tone: amount.isZero() ? undefined : amount.isNegative() ? "down" : "up" };
}

function Hero({ owned, weeks, asOf }: { owned: Owned[]; weeks: PortfolioChange[]; asOf: PlainDate }) {
  return (
    <section aria-label="Value" className="card p-[1.125rem]">
      {owned.map((o) => {
        const week = weeks.find((w) => w.currency === o.currency);
        const unpriced = o.holdings.filter((h) => h.value === null).map((h) => h.ticker);
        if (unpriced.length === o.holdings.length) return <p key={o.currency}>Waiting for prices. They arrive overnight.</p>;
        return (
          <HeroValue
            key={o.currency}
            label={o.priceDate ? `Worth at the ${shortDate(o.priceDate, asOf)} close` : "Worth"}
            value={`$${grouped(o.value, 0)}`}
            unit={o.currency}
            figures={[week ? { label: "This week", ...figure(week.change, week.fraction) } : { label: "This week", text: "Not known yet", tone: "unknown" }, { label: "Since you bought", ...figure(o.gain, o.gainFraction) }]}
            note={unpriced.length > 0 ? `Left out until a price arrives: ${unpriced.join(", ")}.` : null}
          />
        );
      })}
    </section>
  );
}

/** One hue, darkest for the largest, so the bar needs no key beyond the dot on each row. */
const SHADES = ["bg-accent", "bg-accent/75", "bg-accent/55", "bg-accent/40", "bg-accent/25"] as const;
const shade = (i: number) => SHADES[Math.min(i, SHADES.length - 1)]!;

function Holdings({ o, broken, title }: { o: Owned; broken: ReadonlySet<string>; title: string }) {
  return (
    <Section title={title}>
      <div aria-hidden data-motion="grow" className="mb-3 flex h-3 gap-0.5 overflow-hidden rounded-full">
        {o.holdings.map((h, i) => h.share && <span key={h.securityId} className={shade(i)} style={{ width: `${h.share.times(100).toFixed(2)}%` }} />)}
      </div>
      <List label={title}>
        {o.holdings.map((h, i) => (
          <LinkRow
            key={h.securityId}
            href={`/research/security/${h.securityId}`}
            title={
              <span className="flex items-center gap-2">
                {h.share && <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${shade(i)}`} />}
                {h.ticker}
              </span>
            }
            detail={
              <>
                {h.share && `${h.share.gt(0) && h.share.lt("0.01") ? "Under 1" : h.share.times(100).toFixed(0)}% of it · `}
                {grouped(h.units, h.units.isInteger() ? 0 : 2)} shares
                {broken.has(h.securityId) && <span className="block text-negative">A reason for owning it has failed</span>}
              </>
            }
            right={h.value ? `$${grouped(h.value, 0)}` : <span className="font-normal text-muted">No price yet</span>}
            rightDetail={
              h.gain && (
                <span className={h.gain.isZero() ? "" : h.gain.isNegative() ? "text-negative" : "text-positive"}>
                  {signedDollars(h.gain)}
                  {h.gainFraction && ` (${signedPercent(h.gainFraction, 0)})`}
                </span>
              )
            }
          />
        ))}
      </List>
    </Section>
  );
}

const RULE_TITLES: Record<PortfolioRule["result"]["rule"], string> = {
  max_position: "Biggest holding",
  max_moves_together: "Holdings that move together",
  max_sector: "Biggest sector",
  max_speculative: "Speculative ideas",
};
const LEVELS: Record<PolicyRuleLevel, { word: string; tone: "attention" | "plain" | "info" }> = {
  over: { word: "Over", tone: "attention" },
  near: { word: "Close", tone: "attention" },
  within: { word: "Fine", tone: "plain" },
  unknown: { word: "Unsure", tone: "plain" },
};

/** Is it too much in one place, and what would hurt it most? */
async function HealthCheck({ db, userId, today, snapshot }: { db: PortfolioDatabase; userId: string; today: PlainDate; snapshot: PortfolioSnapshot }) {
  const [rules, context] = await Promise.all([loadPortfolioRules(db, userId, today, snapshot), loadStressContext(db, userId, today, snapshot)]);
  const stress = await loadPortfolioStress(db, userId, today, context);
  if (rules.status !== "checked" && !stress) return null;
  return (
    <Section
      title="Health check"
      action={
        <Link className="tap font-semibold text-accent" href="/portfolio/policy">
          Your rules
        </Link>
      }
    >
      <List label="Health check">
        {rules.status === "checked" &&
          rules.rules.map(({ result: r, level }) => (
            <LinkRow
              key={r.rule}
              // A missing sector is set on the allocation page; a missing risk level in a valuation.
              href={level !== "unknown" ? "/portfolio/policy" : r.rule === "max_speculative" ? "/valuation" : "/portfolio/allocation"}
              tag={<Tag tone={LEVELS[level].tone}>{LEVELS[level].word}</Tag>}
              title={RULE_TITLES[r.rule]}
              detail={
                level === "unknown"
                  ? unknownRuleText(r)
                  : r.rule === "max_moves_together" && r.offenders.length === 0 && level === "within"
                    ? "No two of them move closely together"
                    : `Your limit is ${r.limitPercent.toDecimalPlaces(1).toString()}%${r.offenders.length > 0 ? `. This is ${r.offenders.join(", ")}` : ""}`
              }
              right={level !== "unknown" && r.actualPercent && `${r.actualPercent.toFixed(0)}%`}
            />
          ))}
        {stress?.worst && (
          <LinkRow
            href="/portfolio/stress-test"
            tag={<Tag>Tested</Tag>}
            title={`Worst case tried: ${stress.worst.name}`}
            detail={stress.worst.drivers.length > 0 ? `Mostly from ${stress.worst.drivers.map((d) => d.code).join(", ")}` : undefined}
            right={signedPercent(toDecimal(stress.worst.changePercent).dividedBy(100), 0)}
          />
        )}
      </List>
      {rules.status === "checked" && rules.suggested && <p className="mt-2 px-1 text-[0.84375rem] text-muted">These are Orion&apos;s suggested limits. <Link href="/portfolio/policy" className="font-semibold text-foreground underline underline-offset-2">Set your own</Link>.</p>}
    </Section>
  );
}

const TOOLS = [
  { href: "/portfolio/performance", title: "How you're doing", detail: "Your return, and against an index fund" },
  { href: "/portfolio/income", title: "Dividends", detail: "What you were paid and what is coming" },
  { href: "/portfolio/allocation", title: "Where your money sits", detail: "By company, sector, market and currency" },
  { href: "/portfolio/fit", title: "What if I buy this?", detail: "Try an amount before you commit" },
  { href: "/portfolio/sell", title: "What if I sell this?", detail: "The gain, the tax and whether to wait" },
  { href: "/portfolio/opportunities", title: "Best use of new money", detail: "What you hold against what you could hold" },
  { href: "/portfolio/stress-test", title: "Stress test", detail: "What a crash, gold or the dollar would do" },
  { href: "/portfolio/capital-gains", title: "Capital gains", detail: "What you made on sales, by tax year" },
  { href: "/portfolio/classifications", title: "Your own groups", detail: "Split holdings your way and set targets" },
] as const;

function Tools() {
  return (
    <Section title="Look closer">
      <List label="Look closer">
        {TOOLS.map((t) => (
          <LinkRow opens key={t.href} {...t} />
        ))}
      </List>
    </Section>
  );
}
