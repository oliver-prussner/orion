import { groupDigits, signedPercent, stressDrivers, type Decimal, type StressResult } from "@/core/finance";

/** One holding under one scenario, as words and lengths the screen can draw. */
export interface StressHoldingView {
  readonly id: string;
  readonly ticker: string;
  readonly value: string;
  /** Bar lengths, 0 to 100, on one scale for every scenario so they can be compared. */
  readonly now: number;
  readonly after: number;
  /** What moved it: "−25.0%, Australia". Null when it does not move. */
  readonly why: string | null;
}

export interface StressScenarioView {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly assumption: string | null;
  readonly value: string;
  /** "lose $11,304", "gain $592", or null when nothing changes or it is not known. */
  readonly change: string | null;
  readonly percent: string;
  readonly direction: "down" | "up" | "flat" | "unknown";
  readonly drivers: string | null;
  readonly holdings: readonly StressHoldingView[];
}

export interface StressNames {
  readonly ticker: (securityId: string) => string;
  readonly source: (source: string, key: string | null) => string;
}

const dollars = (v: Decimal) => `$${groupDigits(v, 0)}`;

/** A gold or rates move with nothing linked to it says nothing about the holdings: "0%" would read as "safe". */
function notKnown(r: StressResult, linked: ReadonlySet<string>): boolean {
  const factors = Object.keys(r.scenario.factors ?? {});
  return r.change.isZero() && factors.length > 0 && !factors.some((f) => linked.has(f));
}

/** Every scenario ready to draw, with today first. `linked` holds the factors any holding is linked to. */
export function stressViews(results: readonly StressResult[], linked: ReadonlySet<string>, names: StressNames): StressScenarioView[] {
  const first = results[0];
  if (!first) return [];
  const longest = results.flatMap((r) => r.holdings.flatMap((h) => [h.before, h.after])).reduce((a, b) => (b.greaterThan(a) ? b : a), first.before.times(0));
  const length = (v: Decimal) => (longest.isZero() ? 0 : v.div(longest).times(100).toNumber());
  const order = [...first.holdings].sort((a, b) => b.before.comparedTo(a.before)).map((h) => h.securityId);
  const today: StressScenarioView = {
    id: "today",
    name: "Today",
    description: "What your holdings are worth now. Pick a “what if” to see it change.",
    assumption: null,
    value: dollars(first.before),
    change: null,
    percent: "",
    direction: "flat",
    drivers: null,
    holdings: order.map((id) => {
      const h = first.holdings.find((x) => x.securityId === id)!;
      return { id, ticker: names.ticker(id), value: dollars(h.before), now: length(h.before), after: length(h.before), why: null };
    }),
  };
  return [
    today,
    ...results.map((r): StressScenarioView => {
      const unknown = notKnown(r, linked);
      const flat = r.change.isZero();
      const drivers = stressDrivers(r);
      // When no market is singled out, "other markets" means every share, so naming it would only confuse.
      const everywhere = Object.keys(r.scenario.markets).length === 0;
      return {
        id: r.scenario.id,
        name: r.scenario.name,
        description: r.scenario.description,
        assumption: r.scenario.assumption ?? null,
        value: dollars(r.after),
        change: flat ? null : `${r.change.isNegative() ? "lose" : "gain"} ${dollars(r.change.abs())}`,
        percent: unknown ? "Not known" : r.changeFraction ? signedPercent(r.changeFraction) : "0.0%",
        direction: unknown ? "unknown" : flat ? "flat" : r.change.isNegative() ? "down" : "up",
        drivers: drivers.length === 0 ? null : `Most of the ${r.change.isNegative() ? "fall" : "rise"} comes from ${drivers.map((d) => `${names.ticker(d.securityId)} (${d.shareOfChange.times(100).toFixed(0)}%)`).join(", ")}.`,
        holdings: order.map((id) => {
          const h = r.holdings.find((x) => x.securityId === id)!;
          const why = [
            h.priceMove.isZero() ? null : everywhere && h.moveSource === "other" ? signedPercent(h.priceMove) : `${signedPercent(h.priceMove)}, ${names.source(h.moveSource, h.moveKey)}`,
            h.currencyMove.isZero() ? null : `${signedPercent(h.currencyMove)}, currency`,
          ].filter((x) => x !== null);
          return { id, ticker: names.ticker(id), value: dollars(h.after), now: length(h.before), after: length(h.after), why: why.length > 0 ? why.join("; ") : null };
        }),
      };
    }),
  ];
}
