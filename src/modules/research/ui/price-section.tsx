import { pricesRepository } from "@/core/db/repositories/prices";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import type { getDb } from "@/core/db/server";
import { addDays, addMonths, exactPriceText, priceChange, summarisePriceHistory, type DatedClose, type Decimal, type PlainDate, type PriceHistorySummary } from "@/core/finance";
import { shortDate } from "@/lib/ui/dates";
import { Fold } from "@/lib/ui/kit";
import { LineChart, type ChartPeriod } from "@/lib/ui/line-chart";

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
          <PriceChart closes={history} summary={summary} currency={cur} ticker={security.ticker} today={today} />
          {history.length === 1 ? (
            <p className="text-sm text-muted">Only one closing price is stored so far: {exactPriceText(summary.latest.close, cur)} on {shortDate(summary.latest.date, today)}.</p>
          ) : (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
              <Fact wide label={`Range since ${shortDate(summary.first.date, today)}`} value={`${exactPriceText(summary.low.close, cur)} to ${exactPriceText(summary.high.close, cur)}`} />
            </dl>
          )}
          <p className="text-xs text-muted">Closing prices as reported, not adjusted for splits or dividends. Changes are price moves, not total returns.</p>
        </>
      )}
      <Fold summary="About this listing">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
        <Fact label="Exchange" value={security.exchangeCode} />
        <Fact label="Type" value={TYPES[security.type] ?? security.type} />
        <Fact label="Trading currency" value={security.currency} />
        <Fact label="Sector" value={sectors.get(security.id) ?? "Not set. Set it under Portfolio, Where your money sits"} />
        <Fact label="ISIN" value={security.isin ?? "Not recorded"} />
        <Fact label="Status" value={security.status === "active" ? "Listed" : "Delisted"} />
      </dl>
      </Fold>
    </section>
  );
}

function Fact({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? "col-span-full" : undefined}>
      <dt className="text-muted">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function signedPercent(fraction: Decimal): string {
  const text = fraction.times(100).toFixed(1);
  return text === "0.0" || text === "-0.0" ? "0.0%" : fraction.isNegative() ? `${text}%` : `+${text}%`;
}

const PERIODS: Record<number, string> = { 1: "1 month", 3: "3 months", 6: "6 months", 12: "1 year" };

/** The closes as a line to drag along. Everything shown is worked out here, in decimals. */
function PriceChart({ closes, summary, currency, ticker, today }: { closes: readonly DatedClose[]; summary: PriceHistorySummary; currency: string; ticker: string; today: PlainDate }) {
  if (closes.length < 2) return null;
  const sorted = [...closes].sort((a, b) => (a.date < b.date ? -1 : 1));
  const { first, latest } = summary;
  const periods: ChartPeriod[] = summary.changes.map((c) => ({
    id: String(c.months),
    label: PERIODS[c.months] ?? `${c.months} months`,
    from: sorted.findIndex((p) => p.date === c.from.date),
    change: signedPercent(c.change.fraction),
    tone: toneOf(c.change.fraction),
  }));
  // Too new for a whole month: one period from the first price.
  if (periods.length === 0) {
    const fraction = first.close.isZero() ? null : priceChange(first.close, latest.close).fraction;
    periods.push({ id: "all", label: `since ${shortDate(first.date, today)}`, from: 0, change: fraction ? signedPercent(fraction) : "–", tone: fraction ? toneOf(fraction) : undefined });
  }
  return (
    <LineChart
      label={`${ticker} daily closes. Use the arrow keys to move along the line.`}
      points={sorted.map((c) => ({ day: shortDate(c.date, today), text: exactPriceText(c.close, currency), plot: c.close.toNumber() }))}
      periods={periods}
      start={periods[periods.length - 1]!.id}
    />
  );
}

function toneOf(fraction: Decimal): "up" | "down" | undefined {
  return fraction.isZero() ? undefined : fraction.isNegative() ? "down" : "up";
}
