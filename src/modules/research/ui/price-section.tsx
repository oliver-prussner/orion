import { pricesRepository } from "@/core/db/repositories/prices";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import type { getDb } from "@/core/db/server";
import { addDays, addMonths, summarisePriceHistory, type Decimal, type DatedClose, type PlainDate } from "@/core/finance";

type Db = ReturnType<typeof getDb>;

interface SecurityFacts {
  id: string;
  ticker: string;
  name: string;
  type: string;
  currency: string;
  isin: string | null;
  exchangeCode: string;
  status: string;
  listedOn: string | null;
}

const TYPES: Record<string, string> = { stock: "Shares", etf: "ETF" };

/** Key facts and price history for one security (roadmap B1, issue #24), from stored closes only. */
export async function PriceSection({ db, userId, security, today }: { db: Db; userId: string; security: SecurityFacts; today: PlainDate }) {
  // A year of closes, plus a week so the 12-month change has a starting close.
  const from = addDays(addMonths(today, -12), -7);
  const [closes, sectors] = await Promise.all([pricesRepository(db).closesBetween([security.id], from, today), sectorsRepository(db, userId).forSecurities([security.id])]);
  const history = closes.map((c) => ({ date: c.date, close: c.close }));
  const summary = summarisePriceHistory(history);
  const cur = closes[0]?.currency ?? security.currency;

  return (
    <section aria-labelledby="price" className="flex flex-col gap-4">
      <h2 id="price" className="text-lg font-semibold">
        Price
      </h2>
      {!summary ? (
        <p className="text-sm text-muted">No closing prices stored yet. The price check each night fills these in, starting with what you own.</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
            <Fact label={`Last close (${summary.latest.date})`} value={`${summary.latest.close.toFixed(2)} ${cur}`} />
            <Fact label={`Range since ${summary.first.date}`} value={`${summary.low.close.toFixed(2)} to ${summary.high.close.toFixed(2)} ${cur}`} />
            {summary.changes.map((p) => (
              <Fact key={p.months} label={`${p.months === 12 ? "1 year" : `${p.months} month${p.months === 1 ? "" : "s"}`} change`} value={signedPercent(p.change.fraction)} />
            ))}
          </dl>
          <PriceChart closes={history} currency={cur} ticker={security.ticker} />
          <p className="text-xs text-muted">Closing prices as reported, not adjusted for splits or dividends. Changes are price moves, not total returns.</p>
        </>
      )}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        <Fact label="Exchange" value={security.exchangeCode} />
        <Fact label="Type" value={TYPES[security.type] ?? security.type} />
        <Fact label="Trading currency" value={security.currency} />
        <Fact label="Sector" value={sectors.get(security.id) ?? "Not set. Set it under Portfolio, Where your money sits"} />
        <Fact label="ISIN" value={security.isin ?? "Not recorded"} />
        <Fact label="Status" value={security.status === "active" ? "Listed" : "Delisted"} />
      </dl>
    </section>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function signedPercent(fraction: Decimal): string {
  const text = fraction.times(100).toFixed(1);
  return text === "0.0" || text === "-0.0" ? "0.0%" : fraction.isNegative() ? `${text}%` : `+${text}%`;
}

const WIDTH = 640;
const HEIGHT = 200;
const PAD = 4;

/** A server-rendered line of daily closes; no client JavaScript. */
function PriceChart({ closes, currency, ticker }: { closes: readonly DatedClose[]; currency: string; ticker: string }) {
  if (closes.length < 2) return null;
  const sorted = [...closes].sort((a, b) => (a.date < b.date ? -1 : 1));
  // Pixel positions only: plotting needs floating point; no money is calculated here.
  const values = sorted.map((c) => c.close.toNumber());
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = (i: number) => PAD + (i / (sorted.length - 1)) * (WIDTH - 2 * PAD);
  const y = (v: number) => PAD + (1 - (v - min) / span) * (HEIGHT - 2 * PAD);
  const points = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const label = `${ticker} daily closes from ${first.date} (${first.close.toFixed(2)} ${currency}) to ${last.date} (${last.close.toFixed(2)} ${currency}), between ${min.toFixed(2)} and ${max.toFixed(2)}.`;
  return (
    <figure className="flex flex-col gap-1">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={label} className="h-48 w-full text-foreground" preserveAspectRatio="none">
        <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="flex justify-between text-xs text-muted">
        <span>{first.date}</span>
        <span>
          {min.toFixed(2)} to {max.toFixed(2)} {currency}
        </span>
        <span>{last.date}</span>
      </figcaption>
    </figure>
  );
}
