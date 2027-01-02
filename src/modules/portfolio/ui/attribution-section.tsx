import { Fragment, type ReactNode } from "react";
import type { SecurityRow } from "@/core/db/repositories/securities";
import { priceText, signedPercent, type Attribution, type Decimal, type PlainDate } from "@/core/finance";
import { datesInWords, shortDate } from "@/lib/ui/dates";
import { SmallPrint } from "@/lib/ui/kit";
import { PhoneTable } from "@/lib/ui/phone-table";

function percent(value: Decimal | null): string {
  return value === null ? "–" : signedPercent(value, 2).replace("+", "");
}

function signed(value: Decimal): string {
  return value.isNegative() ? "text-negative" : "";
}

const amount = (value: Decimal, currency: string) => <span className={signed(value)}>{priceText(value, currency)}</span>;
const share = (value: Decimal) => <span className={signed(value)}>{percent(value)}</span>;

/**
 * Where the account's return came from over the measured period (performance
 * attribution): per holding and per sector, the gain split into price,
 * currency, dividends and fees, and stock selection against each benchmark.
 */
export function AttributionSection({
  attribution,
  note,
  securities,
  currency,
  today,
}: {
  attribution: Attribution | null;
  note: string | null;
  securities: Map<string, SecurityRow>;
  currency: string;
  today: PlainDate;
}) {
  if (!attribution) return note ? <p className="text-sm text-muted">Where the return came from cannot be worked out: {datesInWords(note, today)}</p> : null;
  const a = attribution;
  const compared = a.benchmarks.filter((b) => b.benchmarkReturn !== null);
  const name = (id: string) => securities.get(id)?.ticker ?? "?";

  return (
    <div data-section="attribution" className="flex flex-col gap-4">
      <div className="card p-4">
        <p className="text-sm text-muted">
          Gain, {shortDate(a.from, today)} to {shortDate(a.to, today)}
        </p>
        <p className="figure-lg mt-1 text-2xl leading-tight font-semibold">
          {priceText(a.gain, currency)}
        </p>
        <p className="mt-1 mb-3 text-sm text-muted">{percent(a.return)} on the average money invested, made of:</p>
        <Parts unit={currency} parts={a} against={[]} />
      </div>

      <ul className="flex flex-col gap-3 text-sm">
        {a.benchmarks.map((b) => (
          <li key={b.label}>
            {b.benchmarkReturn === null ? (
              <span className="text-muted">
                {b.label}: {b.note && datesInWords(b.note, today)}
              </span>
            ) : (
              <>
                {b.label}: the same money, put in on the days you bought, would have {b.sameMoneyGain!.isNegative() ? "lost" : "made"} {priceText(b.sameMoneyGain!.abs(), currency)}{" "}
                {b.withDividends ? "with dividends" : "before dividends"}. Your holdings{" "}
                <span className={signed(b.excess!)}>
                  {b.excess!.isNegative() ? "trailed" : "beat"} it by {priceText(a.gain.minus(b.sameMoneyGain!).abs(), currency)}
                </span>
                . <span className="text-muted">Over the whole period it returned {percent(b.benchmarkReturn)}.</span>
              </>
            )}
          </li>
        ))}
        {a.benchmarks.length === 0 && <li className="text-muted">Choose an index fund below to see how your picks did against the market.</li>}
      </ul>

      <PhoneTable
        label="Return by holding"
        columns={["Holding", "Gain", "Contribution", "Own return", "Share of money"]}
        rows={a.holdings.map((h) => ({
          id: h.securityId,
          cells: [name(h.securityId), amount(h.gain, currency), share(h.contribution), percent(h.ownReturn), percent(h.weight)],
          detail: <Parts unit={currency} parts={h} against={compared.map((b) => [b.label, b.selectionByHolding.get(h.securityId)!])} />,
        }))}
      />

      <PhoneTable
        label="Return by sector"
        columns={["Sector", "Gain", "Contribution", "Share of money"]}
        rows={a.sectors.map((s) => ({
          id: s.sector,
          cells: [s.sector, amount(s.gain, currency), share(s.contribution), percent(s.weight)],
          detail: <Parts unit={currency} parts={s} against={compared.map((b) => [b.label, b.selectionBySector.get(s.sector)!])} />,
        }))}
      />

      <SmallPrint>
        Tap a row to see what its gain is made of. Contribution is a holding&apos;s gain over the average money invested in all holdings, so contributions add up to the return above.
        Selection is the contribution less what the same money would have made in the benchmark, put in and taken out on the same days; selections
        add up to the difference from the benchmark. Currency is what exchange-rate moves added to foreign holdings. A benchmark&apos;s dividends are put back into it once Orion has
        read them; &ldquo;before dividends&rdquo; understates the market by roughly its dividend yield. Set any missing sector under Where your money sits.
      </SmallPrint>
    </div>
  );
}

/** What a gain is made of, shown under its row. */
function Parts({ parts, against, unit }: { unit: string; parts: { price: Decimal; currency: Decimal; dividends: Decimal; fees: Decimal }; against: readonly (readonly [string, Decimal])[] }) {
  const rows: [string, ReactNode][] = [
    ["Share price", amount(parts.price, unit)],
    ["Currency", amount(parts.currency, unit)],
    ["Dividends", amount(parts.dividends, unit)],
    ["Brokerage and fees", amount(parts.fees.isZero() ? parts.fees : parts.fees.negated(), unit)],
    ...against.map(([label, value]): [string, ReactNode] => [`Selection vs ${label}`, share(value)]),
  ];
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
      {rows.map(([label, value]) => (
        <Fragment key={label}>
          <dt className="text-muted">{label}</dt>
          <dd className="text-right tabular-nums">{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
