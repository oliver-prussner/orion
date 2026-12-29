import Link from "next/link";
import { firstLooksRepository } from "@/core/db/repositories/first-looks";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import type { getDb } from "@/core/db/server";
import type { Decimal, PlainDate } from "@/core/finance";
import { cameDown, FIRST_LOOK_VERDICTS, gapToPrice, listingKey, newestLooks, type FirstLook, type FirstLookVerdict, type LaterClose } from "@/core/research/first-looks";
import { laterCloses } from "@/core/research/first-looks-load";
import { companyHref } from "@/lib/company-links";
import { datesInWords, shortDate } from "@/lib/ui/dates";
import { Empty, Section, SmallPrint } from "@/lib/ui/kit";
import { searchKeys } from "@/lib/ui/code-keys";
import { FIELD, QUIET_BUTTON } from "./field";

type Database = ReturnType<typeof getDb>;
/** Rows shown under one heading; the search box finds the rest. */
const ROWS = 40;

const GROUPS: Readonly<Record<FirstLookVerdict | "again", { title: string; about: string }>> = {
  again: { title: "Down to the price to look again", about: "Passed over before, and the price has since come down to the one Claude named. Claude looks at these again first." },
  full_case: { title: "Worth a full case", about: "Cheap enough against a rough value to be researched in full." },
  on_hold: { title: "On hold", about: "Good, but not at the price then, or not until something happens." },
  set_aside: { title: "Set aside", about: "Not worth more work now." },
};

const SIGN: Readonly<Record<string, string>> = { AUD: "A$", USD: "US$" };
/** Cents, or tenths of a cent for a share under a dollar that has them. */
const money = (v: Decimal, currency: string) => `${SIGN[currency] ?? `${currency} `}${v.toFixed(v.lessThan(1) && v.decimalPlaces() > 2 ? 3 : 2)}`;

/** "Rough value US$1.00 to US$4.00, middle US$3.00: 20% above its price of US$2.50 on 28 Dec." */
export function lookValueLine(look: FirstLook, today: PlainDate): string {
  const price = `${money(look.price, look.currency)} on ${shortDate(look.priceDate, today)}`;
  const gap = gapToPrice(look);
  if (!look.values || !gap) return `Not valued. Its price was ${price}.`;
  const pct = gap.times(100).toDecimalPlaces(0);
  const against = pct.isZero() ? "level with" : `${pct.abs().toString()}% ${pct.isNegative() ? "below" : "above"}`;
  return `Rough value ${money(look.values.bear, look.currency)} to ${money(look.values.bull, look.currency)}, middle ${money(look.values.base, look.currency)}: ${against} its price of ${price}.`;
}

/** What happened to the price since, when it came down far enough. */
export const cameDownLine = (later: LaterClose, currency: string, today: PlainDate) => `It has since come down to ${money(later.close, currency)}, on ${shortDate(later.on, today)}.`;

/** When it is worth another look, in one sentence; null when nothing was said. */
export function lookAgainLine(look: FirstLook): string | null {
  const parts = [look.lookAgainBelow && `at ${money(look.lookAgainBelow, look.currency)} or less`, look.lookAgainWhen].filter(Boolean);
  return parts.length ? `Look again: ${parts.join(", or ")}.`.replace(/\.\.$/, ".") : null;
}

/** Why a company Orion found is not being researched. */
export function PassedOver({ look, today }: { look: FirstLook; today: PlainDate }) {
  const again = lookAgainLine(look);
  return (
    <div className="mt-2 flex flex-col gap-1.5 rounded-lg bg-surface p-3">
      <p className="font-semibold">
        Claude looked on {shortDate(look.lookedOn, today)} and {look.verdict === "on_hold" ? "put it on hold" : "set it aside"}
      </p>
      <p>{datesInWords(look.reason, today)}</p>
      <p className="text-[0.84375rem] text-muted">
        {lookValueLine(look, today)} {again && datesInWords(again, today)}
      </p>
    </div>
  );
}

const widestGapFirst = (a: FirstLook, b: FirstLook) => (gapToPrice(b)?.toNumber() ?? -Infinity) - (gapToPrice(a)?.toNumber() ?? -Infinity);

/** Every company Claude valued roughly, what it was worth then and what came of it (D-155). */
export async function FirstLooks({ db, userId, today, query }: { db: Database; userId: string; today: PlainDate; query: string }) {
  const all = [...newestLooks(await firstLooksRepository(db, userId).all()).values()];
  if (all.length === 0) return <Empty>No first looks yet. Each company Claude values roughly while searching is listed here, with the reason it was passed on or passed over.</Empty>;
  const wanted = query.trim().toUpperCase();
  const matches = wanted ? all.filter((l) => l.ticker.includes(wanted) || l.companyName.toUpperCase().includes(wanted)) : all;
  const closes = await laterCloses(db, all);
  const groupOf = (l: FirstLook) => (cameDown(l, closes.get(listingKey(l))) ? "again" : l.verdict);
  const groups = (["again", ...FIRST_LOOK_VERDICTS] as const).map((verdict) => {
    const here = matches.filter((l) => groupOf(l) === verdict).sort(widestGapFirst);
    return { verdict, count: here.length, shown: here.slice(0, ROWS) };
  }).filter((g) => g.count > 0);
  const shown = groups.flatMap((g) => g.shown);
  const master = securityMasterRepository(db);
  const held = new Map<string, string>();
  for (const exchange of new Set(shown.map((l) => l.exchangeCode))) {
    for (const [ticker, s] of await master.findActive(exchange, shown.filter((l) => l.exchangeCode === exchange).map((l) => l.ticker))) held.set(`${exchange}:${ticker}`, s.id);
  }
  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="text-[0.9375rem] text-muted">
          Claude has valued {all.length === 1 ? "1 company" : `${all.length} companies`} roughly while looking for big gaps between price and value. These are quick estimates by Claude, not advice, and the prices are from the day of the look.
        </p>
        <form role="search" className="mt-3 flex gap-2">
          <input type="hidden" name="show" value="looks" />
          <label className="min-w-0 flex-1">
            <span className="sr-only">Find a company</span>
            <input name="q" {...searchKeys} type="search" defaultValue={query} maxLength={60} placeholder="Code or name" className={FIELD} />
          </label>
          <button className={QUIET_BUTTON}>Find</button>
        </form>
      </div>
      {groups.length === 0 && <Empty>No company looked at matches &ldquo;{query}&rdquo;.</Empty>}
      {groups.map(({ verdict, count, shown: rows }) => (
        <Section key={verdict} title={`${GROUPS[verdict].title} (${count})`}>
          <p className="mb-3 text-[0.9375rem] text-muted">{GROUPS[verdict].about}</p>
          <ul aria-label={GROUPS[verdict].title} className="card divide-y divide-border px-4">
            {rows.map((l) => {
              const id = held.get(listingKey(l));
              const again = lookAgainLine(l);
              return (
                <li key={listingKey(l)} className="py-3.5 text-[0.9375rem] leading-snug">
                  {id ? (
                    <Link href={companyHref(id)} className="block font-semibold text-accent">
                      {l.companyName}
                    </Link>
                  ) : (
                    <span className="block font-semibold">{l.companyName}</span>
                  )}
                  <span className="mt-0.5 block text-[0.84375rem] text-muted">
                    {listingKey(l)}, looked at {shortDate(l.lookedOn, today)}
                  </span>
                  <p className="mt-1.5 tabular-nums">{lookValueLine(l, today)}</p>
                  {verdict === "again" && <p className="mt-1.5 font-semibold">{cameDownLine(closes.get(listingKey(l))!, l.currency, today)}</p>}
                  <p className="mt-1.5">{datesInWords(l.reason, today)}</p>
                  {again && <p className="mt-1.5 text-muted">{datesInWords(again, today)}</p>}
                </li>
              );
            })}
          </ul>
          {count > rows.length && (
            <p className="mt-3 text-[0.9375rem] text-muted">
              Showing the {rows.length} with the widest gap. Find any other by its code or name above.
            </p>
          )}
        </Section>
      ))}
      <SmallPrint>
        <p>The three values are what a share would be worth if things go badly, as expected, or well, from Claude&apos;s own quick reading of the accounts and news. A company is looked at again after about six months, or sooner when its price or the event named here comes. Orion sees the prices of US companies nobody follows two to six weeks late, and has none for ASX companies nobody follows.</p>
      </SmallPrint>
    </div>
  );
}
