import { dateStanding, dateTitle } from "@/core/catalysts/words";
import type { ReactNode } from "react";
import { RANKING_YEARS } from "@/core/portfolio";
import { shownScore } from "@/core/research/opportunity-ranking";
import { keptText } from "@/core/research/promise-words";
import { verdictTitle } from "@/core/research/opportunity-words";
import { plainDate, priceText, type Decimal } from "@/core/finance";
import { shortDate } from "@/lib/ui/dates";
import { PhoneTable } from "@/lib/ui/phone-table";
import type { SideBySideColumn } from "../services/side-by-side";

const percent = (value: Decimal, places = 1) => `${value.times(100).toFixed(places)}%`;

/** A short answer for the table, and the sentence behind it for when the row is opened. */
interface Answer {
  readonly short: ReactNode;
  readonly why: string;
  readonly missing?: true;
}
const none = (why: string): Answer => ({ short: <span className="font-sans text-muted">none</span>, why, missing: true });

function score(run: SideBySideColumn["quality"], today: string): Answer {
  if (!run) return none("Not scored.");
  if (run.total === null) return none(`Not enough evidence, grade ${run.grade}.`);
  const shown = shownScore(run)!.toFixed(0);
  return { short: shown, why: `${shown} out of 100, evidence grade ${run.grade}, ${shortDate(run.asOf, today)}.${run.verdict ? ` ${verdictTitle(run.verdict)}.` : ""}` };
}

const MEASURES: readonly { label: string; answer: (c: SideBySideColumn, today: string) => Answer }[] = [
  {
    label: "Last price",
    answer: (c, today) => (c.price ? { short: priceText(c.price.close, c.price.currency), why: `Close on ${shortDate(c.price.date, today)}.` } : none("No price stored.")),
  },
  { label: "Quality score", answer: (c, today) => score(c.quality, today) },
  { label: "Opportunity score", answer: (c, today) => score(c.opportunity, today) },
  {
    label: "Price against value",
    answer: (c, today) => {
      if (c.valuationGap === null || !c.intrinsic) return none(`${c.valuationNote}.`.replace(/\.\.$/, "."));
      const { valuePerShare, low, high, currency, asOf } = c.intrinsic;
      const over = c.valuationGap.isPositive() && !c.valuationGap.isZero();
      return {
        short: <span className={over ? "text-negative" : "text-positive"}>{`${percent(c.valuationGap.abs())} ${over ? "over" : "under"}`}</span>,
        why: `Most likely worth ${priceText(valuePerShare, currency)}, from ${priceText(low, currency)} to ${priceText(high, currency)}. Valued ${shortDate(asOf, today)}.`,
      };
    },
  },
  {
    label: "Expected a year",
    answer: (c, today) => {
      const e = c.expected;
      if (!e?.expectedReturn) return none(e?.reason ?? "No valuation yet.");
      return {
        short: <span className={e.expectedReturn.isNegative() ? "text-negative" : undefined}>{percent(e.expectedReturn).replace("-", "\u2212")}</span>,
        why: `What the valuation of ${shortDate(e.valuedOn, today)} expects over ${RANKING_YEARS} years${e.priceDate ? `, from the price on ${shortDate(e.priceDate, today)}` : ""}. An estimate.`,
      };
    },
  },
  {
    label: "Fall in the bad case",
    answer: (c) => {
      const fall = c.expected?.downside;
      if (!fall) return none("No bad case in a valuation yet.");
      return fall.isPositive() && !fall.isZero() ? { short: percent(fall, 0), why: "How far the price would fall to reach the bad case's value." } : { short: "0%", why: "The price is already at or below the bad case's value." };
    },
  },
  {
    label: "Buy below",
    answer: (c) =>
      c.buyBelow
        ? {
            short: priceText(c.buyBelow.price, c.buyBelow.currency),
            why: c.buyBelow.gap === null ? "No price to compare it with." : c.buyBelow.gap.isPositive() && !c.buyBelow.gap.isZero() ? `The price needs to fall ${percent(c.buyBelow.gap.dividedBy(c.buyBelow.gap.plus(1)))}.` : "The price is at or below it.",
          }
        : none("Needs a valuation with expected returns."),
  },
  {
    label: "Risk, 1 to 5",
    answer: (c, today) =>
      c.risk
        ? {
            short: String(c.risk.rating.rating),
            why: `5 is the riskiest. The price swings ${percent(c.risk.volatility, 0)} a year and its largest fall was ${percent(c.risk.largestFall, 0)}, ${shortDate(c.risk.from, today)} to ${shortDate(c.risk.to, today)}.`,
          }
        : none("Needs about a month of prices."),
  },
  {
    label: "Dividend yield",
    answer: (c) => {
      if (c.trailingDividend === null) return none("No price stored.");
      if (c.trailingDividend.isZero()) return none("No dividend recorded in the last 12 months.");
      const paid = `${c.trailingDividend.toFixed(3)} ${c.price?.currency ?? ""} a share in the last 12 months${c.latestFranking !== null ? `, latest ${c.latestFranking.toFixed(0)}% franked` : ""}.`;
      return c.dividendYield ? { short: percent(c.dividendYield, 2), why: paid } : none(paid);
    },
  },
  {
    label: "Management kept its word",
    answer: (c) => {
      const kept = keptText(c.credibility ?? undefined);
      return kept ? { short: `${c.credibility!.delivered} of ${c.credibility!.resolved}`, why: `${kept}.` } : none("No forecast or promise checked yet.");
    },
  },
  {
    label: "Next date",
    answer: (c, today) => {
      const [next] = c.nextCatalysts;
      if (!next) return none("No dates known yet.");
      return { short: shortDate(next.eventDate, today), why: c.nextCatalysts.map((e) => `${shortDate(e.eventDate, today)}: ${dateTitle(e)}, ${dateStanding(plainDate(today), e)}`).join(". ") };
    },
  },
];

/**
 * Up to five companies side by side: scores, price against value, risk rating,
 * dividends and coming dates, each from Orion's stored records.
 */
export function SideBySideTable({ companies, columns, today }: { companies: readonly { securityId: string; label: string; short: string }[]; columns: Map<string, SideBySideColumn>; today: string }) {
  const all = MEASURES.map((m) => ({
    label: m.label,
    answers: companies.map((c) => {
      const column = columns.get(c.securityId);
      return { company: c, answer: column ? m.answer(column, today) : none("Nothing stored.") };
    }),
  }));
  // A row nobody has a figure for says nothing, so those are named together underneath.
  const rows = all.filter((m) => m.answers.some((a) => !a.answer.missing));
  const empty = all.filter((m) => !rows.includes(m)).map((m) => m.label.toLowerCase());
  return (
    <>
      {rows.length > 0 && (
      <PhoneTable
        label="Companies side by side"
        columns={["Measure", ...companies.map((c) => c.short)]}
          rows={rows.map((m) => ({
            id: m.label.replace(/\W+/g, "-").toLowerCase(),
            cells: [m.label, ...m.answers.map((a) => a.answer.short)],
            detail: (
              <dl className="flex flex-col gap-2">
                {m.answers.map((a) => (
                  <div key={a.company.securityId}>
                    <dt className="font-semibold">{a.company.label}</dt>
                    <dd className="text-muted">{a.answer.why}</dd>
                  </div>
                ))}
              </dl>
            ),
          }))}
        />
      )}
      {empty.length > 0 && <p className="mt-2.5 text-[0.9375rem]">Nothing to compare yet for {empty.join(", ").replace(/, ([^,]*)$/, " or $1")}.</p>}
      <p className="mt-2.5 text-sm text-muted">{rows.length > 0 && "Tap a row for what is behind it. "}Everything here is from Orion&apos;s own records today: your latest scores and valuations, stored prices and dividends, and the dates Orion expects or you entered.</p>
    </>
  );
}
