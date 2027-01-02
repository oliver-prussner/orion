import Link from "next/link";
import type { ReactNode } from "react";
import type { DcfValuationVersion, ValuationVersion } from "@/core/db/repositories/valuations";
import { BUY_BELOW_HORIZON_YEARS, BUY_BELOW_MARGIN, buyBelowPrice, downsideToUpside, medianOfPasses, priceScale, SCENARIO_NAMES, toDecimal, type Decimal } from "@/core/finance";
import { adjustedReturn, type ReturnAdjustment } from "@/core/predictions";
import type { ReverseOutput } from "@/core/valuation/inputs";
import type { MarketImplied } from "@/core/valuation/market-implied";
import { datesInWords, shortDate } from "@/lib/ui/dates";
import { Halves, List, PriceScale, Row, Section, SmallPrint } from "@/lib/ui/kit";
import { RISK_TIER_OPTIONS, SCENARIO_LABELS } from "../services/form-fields";
import { CaseSwitch, type CaseView } from "./case-switch";
import { percent, shareText } from "./format";

const CASE_WORDS = { bear: "If it goes badly", base: "Most likely worth", bull: "If it goes well" } as const;
const dated = (date: string) => `${shortDate(date)} ${date.slice(0, 4)}`;

/** The price a value is compared with: the last stored close, or the one typed when it was valued. */
export interface ComparePrice {
  readonly price: Decimal;
  readonly date: string | null;
}

/** "Worth 44.3% more than the price of $12.00 on 18 Dec 2026." */
function versus(value: string, against: ComparePrice | null, currency: string): Pick<CaseView, "versus" | "tone"> {
  if (!against || !against.price.isPositive()) return {};
  const gap = toDecimal(value).dividedBy(against.price).minus(1);
  const price = `the price of ${shareText(against.price, currency)}${against.date ? ` on ${dated(against.date)}` : ""}`;
  if (gap.abs().lessThan("0.0005")) return { versus: `The same as ${price}`, tone: null };
  return { versus: `${percent(gap.abs())} ${gap.isNegative() ? "less" : "more"} than ${price}`, tone: gap.isNegative() ? "down" : "up" };
}

/** One figure when every year is the same, otherwise first and last. */
function yearly(values: readonly string[]): string {
  const text = values.map((v) => percent(v));
  if (new Set(text).size <= 1) return text[0] ?? "not known";
  return `${text[0]} to ${text.at(-1)}`;
}

function assumptions(v: ValuationVersion, s: (typeof SCENARIO_NAMES)[number]): CaseView["assumes"] {
  if (v.method === "risked_nav") return [];
  const c = v.inputs.scenarios[s];
  return [
    { label: "Revenue growth a year", value: yearly(c.years.map((y) => y.revenueGrowth)) },
    { label: "EBIT margin", value: yearly(c.years.map((y) => y.ebitMargin)) },
    { label: "Discount rate", value: percent(c.discountRate) },
    c.terminal.method === "perpetuity_growth" ? { label: "Growth after the forecast", value: percent(c.terminal.growthRate) } : { label: "Sold at", value: `${toDecimal(c.terminal.evToEbitda).toFixed(1)}x EBITDA` },
  ];
}

const EXPLORER_WHY = { bear: "Every project fails.", base: "Each project at the chance you gave it.", bull: "Every project is built." } as const;

/** What the share is worth, whether the price is right, and what that would earn. */
export function VersionValue({
  version: v,
  against,
  requiredReturnPercent,
  suggested,
  adjustment,
  marketImplied,
}: {
  version: ValuationVersion;
  against: ComparePrice | null;
  requiredReturnPercent: Decimal | null;
  /** True while the required return is Orion's own, because ollie has saved none. */
  suggested: boolean;
  adjustment: ReturnAdjustment | null;
  marketImplied: MarketImplied | null;
}) {
  const o = v.outputs;
  const c = v.currency;
  const atHorizon = o.price?.expectedReturns?.find((h) => h.years === BUY_BELOW_HORIZON_YEARS);
  const buy = atHorizon && requiredReturnPercent ? buyBelowPrice(atHorizon.expectedValue, requiredReturnPercent.dividedBy(100)) : null;
  const values = { low: toDecimal(o.scenarios.bear.valuePerShare), base: toDecimal(o.scenarios.base.valuePerShare), high: toDecimal(o.scenarios.bull.valuePerShare) };
  const marks = against && priceScale(against.price, values, buy && buy.price.isPositive() ? buy.price : null);

  const cases: CaseView[] = SCENARIO_NAMES.map((s) => ({
    id: s,
    short: SWITCH_WORDS[s],
    label: CASE_WORDS[s],
    value: shareText(o.scenarios[s].valuePerShare, c),
    ...versus(o.scenarios[s].valuePerShare, against, c),
    assumes: assumptions(v, s),
    why: v.method === "risked_nav" ? EXPLORER_WHY[s] : v.inputs.scenarios[s].rationale || null,
  }));
  if (o.weightedValuePerShare) {
    cases.push({
      id: "weighted",
      short: "Weighted",
      label: "The three cases, weighted by their chances",
      value: shareText(o.weightedValuePerShare, c),
      ...versus(o.weightedValuePerShare, against, c),
      assumes: [],
      why: v.method === "dcf" && v.inputs.weightPasses ? passesText(v.inputs.weightPasses) : null,
    });
  }

  return (
    <Halves flush>
      <>
        <CaseSwitch cases={cases} scale={marks ? <PriceScale marks={marks} /> : null} />
        <Cautions version={v} />
        {o.price && <AgainstPrice version={v} requiredReturnPercent={requiredReturnPercent} suggested={suggested} buy={buy} />}
      </>
      <>
        {o.price && <Returns version={v} adjustment={adjustment} />}
        {v.method === "dcf" && <PriceAssumes version={v} marketImplied={marketImplied} />}
      </>
    </Halves>
  );
}

/** The probabilities as the median of three independent passes, and how far apart the passes were (issue #242). */
function passesText(passes: NonNullable<DcfValuationVersion["inputs"]["weightPasses"]>): string {
  const { weights, spread, maxSpread } = medianOfPasses(passes);
  const pc = (d: Decimal) => `${d.times(100).toDecimalPlaces(1).toString()}%`;
  return `Probabilities are the median of three independent passes: ${pc(weights.bear)} that it goes badly, ${pc(weights.base)} for the most likely case and ${pc(weights.bull)} that it goes well. The passes differed by up to ${pc(spread.bear)}, ${pc(spread.base)} and ${pc(spread.bull)}${maxSpread.greaterThan("0.15") ? ", which is wide: the odds are unsure." : "."}`;
}

/** Four buttons share a phone's width, so each case gets one word there; the big figure above says it in full. */
const SWITCH_WORDS = { bear: "Bad", base: "Likely", bull: "Good" } as const;

/** Anything about this version that should lower trust in the figure above. */
function Cautions({ version: v }: { version: ValuationVersion }) {
  const lines: ReactNode[] = [];
  if (v.method === "dcf") {
    if (!v.outputs.ordered) lines.push("The three values are out of order: a worse case is worth more than a better one. Check which is which.");
    const under = SCENARIO_NAMES.filter((s) => toDecimal(v.outputs.scenarios[s].valuePerShare).isNegative());
    if (under.length > 0) lines.push(`${under.map((s) => SCENARIO_LABELS[s]).join(" and ")}: below zero because the company would owe more than the business is worth. The shares could end up worth nothing, but you can't lose more than you paid.`);
    const share = v.outputs.scenarios.base.terminalShareOfEnterpriseValue;
    if (toDecimal(share).greaterThan("0.75")) lines.push(`${percent(share, 0)} of the most likely value comes from after the forecast ends, so it depends heavily on the long-run assumptions.`);
  } else if (SCENARIO_NAMES.some((s) => toDecimal(v.outputs.scenarios[s].navPerShare).isNegative())) {
    lines.push("In at least one case borrowings and costs exceed what the projects and cash are worth, so that value is shown as zero: shareholders cannot lose more than their shares.");
  }
  if (lines.length === 0) return null;
  return (
    <div role="note" aria-label="Take care" className="card flex flex-col gap-2 border-l-2 border-l-border-strong p-4 text-[0.9375rem]">
      {lines.map((l, i) => (
        <p key={i}>{l}</p>
      ))}
    </div>
  );
}

const RISK_TIER_NAMES: Record<string, string> = Object.fromEntries(RISK_TIER_OPTIONS.map((o) => [o.value, o.label]));

/** Every figure here is as saved with the version, at the price it was valued against. */
function AgainstPrice({ version: v, requiredReturnPercent, suggested, buy }: { version: ValuationVersion; requiredReturnPercent: Decimal | null; suggested: boolean; buy: ReturnType<typeof buyBelowPrice> | null }) {
  const p = v.outputs.price!;
  const c = v.currency;
  const margin = toDecimal(p.marginOfSafety);
  // Worked out again from the saved values: versions saved before the bear value stopped at zero hold a loss above 100%.
  const swing = p.downsideToUpside && downsideToUpside(v.outputs.scenarios.bear.valuePerShare, v.outputs.scenarios.bull.valuePerShare, p.price);
  const required = percent(v.inputs.requiredMarginOfSafety, 0);
  const position = p.position === "at_or_below_entry_price" ? "The price is at or below it." : p.position === "above_value" ? "The price is above the most likely value." : "The price is between it and the most likely value.";
  const below = buy && toDecimal(p.price).lessThanOrEqualTo(buy.price);
  return (
    <Section title="Is the price right?">
      <p className="mb-2.5 text-[0.9375rem] text-muted">
        At {shareText(p.price, c)}
        {p.priceDate && `, the price on ${dated(p.priceDate)}`}, when this was valued.
      </p>
      <List label="Against the price">
        {buy && requiredReturnPercent ? (
          <Row
            title="Buy-below price"
            detail={`At or below it, the ${buy.years}-year return is at least ${percent(buy.targetReturn)} a year: ${suggested ? "the" : "your"} ${requiredReturnPercent.toString()}%${suggested ? " Orion suggests asking for" : ""} plus ${BUY_BELOW_MARGIN.times(100).toString()} points. The price is ${below ? "at or below it." : "above it, so wait."}`}
            right={shareText(buy.price, c)}
          />
        ) : (
          p.expectedReturns && (
            <Row
              title="Buy-below price"
              detail={
                <>
                  Set the return you ask for in{" "}
                  <Link href="/portfolio/policy" className="underline">
                    your rules
                  </Link>{" "}
                  to see it.
                </>
              }
            />
          )
        )}
        <Row title="Margin of safety" detail={margin.isNegative() ? "The price is above the most likely value." : "How far the price is below the most likely value."} right={percent(p.marginOfSafety)} />
        <Row title={`Price for a ${required} margin`} detail={position} right={shareText(p.entryPrice, c)} />
        {swing && (
          <Row
            title="Loss against gain"
            detail={
              swing.ratio
                ? `Down to the value if it goes badly, against up to the value if it goes well. You risk ${swing.ratio.toFixed(2)} for each 1 you could gain.`
                : "There is no gain even if it goes well."
            }
            right={`\u2212${percent(swing.downside)}`}
            rightDetail={`+${percent(swing.upside)}`}
          />
        )}
        <Row title="Risk tier" detail={v.inputs.riskTier ? `${RISK_TIER_NAMES[v.inputs.riskTier] ?? v.inputs.riskTier}. ${v.inputs.riskTierReason ?? ""}` : "Not chosen."} />
      </List>
    </Section>
  );
}

function Returns({ version: v, adjustment }: { version: ValuationVersion; adjustment: ReturnAdjustment | null }) {
  const price = v.outputs.price!;
  const adjusted = adjustment?.status === "adjusted" ? adjustment : null;
  return (
    <Section title="What it could earn">
      <List label="Yearly return">
        {price.impliedReturn !== undefined && v.method === "dcf" && (
          <Row title="If the most likely case comes true" detail="Whatever the share price does meanwhile." right={price.impliedReturn ? percent(price.impliedReturn) : "No rate fits"} rightDetail={price.impliedReturn && "a year"} />
        )}
        {price.expectedReturns?.map((h) => (
          <Row
            key={h.years}
            title={`If the price gets there by year ${h.years}`}
            detail={`Weighted value then ${shareText(h.expectedValue, v.currency)}${adjusted ? `. Read through Orion's record: ${percent(adjustedReturn(h.annualReturn, adjusted))} a year` : ""}`}
            right={percent(h.annualReturn)}
            rightDetail="a year"
          />
        ))}
        {!price.expectedReturns && <Row title="If the price reaches its value" detail={price.expectedReturnsError ?? "Give the three values their chances to see these returns."} />}
      </List>
      <SmallPrint summary="Why not to count on these">
        They assume the market closes the gap to value by that year, which it may never do, so a cheap share shows a large one-year figure.
        The value if it goes badly is held flat, and the other two grow at {v.method === "risked_nav" ? "the required return" : "their discount rate"} while waiting
        {price.expectedReturns && price.expectedReturnsMethod === undefined ? " (this older version also grew that value, method 1)" : ""}.
      </SmallPrint>
      {adjustment && (
        <p className="mt-2 text-[0.9375rem]" role="note" aria-label="Forecast track record">
          {adjustment.note}{" "}
          <Link href="/research/scorecard#track-record" className="tap font-semibold text-accent">
            See the record
          </Link>
        </p>
      )}
    </Section>
  );
}

function PriceAssumes({ version: v, marketImplied }: { version: DcfValuationVersion; marketImplied: MarketImplied | null }) {
  const reverse = v.outputs.price?.reverse;
  if (!reverse && !marketImplied) return null;
  return (
    <Section title="What the price already assumes">
      {reverse && (
        <>
          <List label="What the price needs">
            <ReverseRow label="Revenue growth" output={reverse.revenueGrowth} />
            <ReverseRow label="EBIT margin" output={reverse.ebitMargin} />
          </List>
          <p className="mt-2.5 text-sm text-muted">Each line changes one assumption of the most likely case, the same in every forecast year, until the value equals the price.</p>
        </>
      )}
      {marketImplied && (
        <div className="mt-1" role="note" aria-label="What today's price assumes">
          <SmallPrint summary="Against its own record, at the latest price">
          {marketImplied.sentences.map((line) => (
            <p key={line} className="mb-2 text-foreground">
              {datesInWords(line, marketImplied.priceDate)}
            </p>
          ))}
          <p>Everything else in the most likely case is unchanged; history is from stored annual statements. This feeds the opportunity score&apos;s expectation gap.</p>
          </SmallPrint>
        </div>
      )}
    </Section>
  );
}

function ReverseRow({ label, output }: { label: string; output: ReverseOutput }) {
  if ("error" in output) return <Row title={label} detail={output.error} />;
  const gap = toDecimal(output.gap);
  const size = gap.abs().times(100).toFixed(1);
  return (
    <Row
      title={label}
      detail={`Your most likely case says ${percent(output.entered)}.${output.monotonic ? "" : " This may not be the only answer, because the value does not rise steadily with this assumption."}`}
      right={percent(output.implied)}
      rightDetail={gap.abs().lessThan("0.0005") ? "the same" : `${size} points ${gap.isNegative() ? "less" : "more"}`}
    />
  );
}
