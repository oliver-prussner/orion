import { compareDates, toDecimal, type Decimal, type PlainDate } from "@/core/finance";

/**
 * Bias checks (PRODUCT_SPEC §18, issue #197): rule-based flags on ollie's own
 * records, each naming the records behind it. Pure. A flag is a prompt to look
 * again, not a verdict.
 */

export type BiasKind = "thesis_after_fall" | "averaging_down" | "holding_without_revaluing" | "concentration_creep" | "conviction_without_evidence";

export const BIAS_LABELS: Record<BiasKind, string> = {
  thesis_after_fall: "Reasons rewritten after a price fall",
  averaging_down: "Averaging down without new information",
  holding_without_revaluing: "Holding a fall without valuing again",
  concentration_creep: "Position above the policy limit",
  conviction_without_evidence: "Conviction raised without new evidence",
};

/** Default thresholds, as fractions of the earlier price. */
export const BIAS_THRESHOLDS = { thesisFall: "0.2", averagingDownFall: "0.1", holdFall: "0.2" } as const;

/**
 * What counts as new information for the thesis and averaging-down checks
 * (issue #252): research, a bear case or a valuation. A note is ollie's own
 * words, not new evidence, so it never clears a flag.
 */
export const NEW_INFORMATION_KINDS = ["research", "bear_case", "valuation"] as const;

export interface BiasInputs {
  readonly theses: readonly { readonly id: string; readonly versionNumber: number; readonly createdOn: PlainDate; readonly conviction?: number | null }[];
  /** Buy decisions and buy trades; `price` is the trade price per unit, or null to use the close that day. */
  readonly buys: readonly { readonly id: string; readonly source: "decision" | "trade"; readonly date: PlainDate; readonly price: Decimal | null }[];
  readonly holds: readonly { readonly id: string; readonly decidedOn: PlainDate }[];
  /** New information: research versions, bear cases, valuation versions, notes. */
  readonly information: readonly { readonly kind: "research" | "bear_case" | "valuation" | "note"; readonly date: PlainDate; readonly label: string }[];
  /** The security's share of the portfolio and the investment policy's largest-position limit, both in percent. */
  readonly concentration?: { readonly weightPercent: Decimal; readonly limitPercent: Decimal; readonly policyVersion: number; readonly asOf: PlainDate } | null;
  /** Sell decisions, to tell whether the position was looked at since the last buy. */
  readonly sells?: readonly { readonly id: string; readonly decidedOn: PlainDate }[];
  /** Closes, any order. */
  readonly closes: readonly { readonly date: PlainDate; readonly close: Decimal }[];
}

export interface BiasFlag {
  readonly kind: BiasKind;
  readonly on: PlainDate;
  /** Plain-English explanation with the figures. */
  readonly message: string;
  /** Ids of the records behind the flag (theses, decisions, trades). */
  readonly records: readonly string[];
}

const pct = (d: Decimal) => `${d.times(100).toFixed(1)}%`;

/** Last close on or before the date. */
function closeOn(closes: BiasInputs["closes"], date: PlainDate): Decimal | null {
  let best: { date: PlainDate; close: Decimal } | null = null;
  for (const c of closes) if (compareDates(c.date, date) <= 0 && (!best || compareDates(c.date, best.date) > 0)) best = c;
  return best?.close ?? null;
}

/** Fall from `from` to `to` as a fraction of `from` (negative when it rose). */
const fall = (from: Decimal, to: Decimal) => from.minus(to).dividedBy(from);

/** Information dated after `from` and on or before `to`. */
const informationBetween = (info: BiasInputs["information"], from: PlainDate, to: PlainDate, kinds?: readonly string[]) =>
  info.filter((i) => compareDates(i.date, from) > 0 && compareDates(i.date, to) <= 0 && (!kinds || kinds.includes(i.kind)));

export function biasChecks(input: BiasInputs, thresholds: { thesisFall?: string; averagingDownFall?: string; holdFall?: string } = {}): BiasFlag[] {
  const t = { ...BIAS_THRESHOLDS, ...thresholds };
  const flags: BiasFlag[] = [];

  const theses = [...input.theses].sort((a, b) => a.versionNumber - b.versionNumber);
  for (let i = 1; i < theses.length; i++) {
    const prev = theses[i - 1]!;
    const next = theses[i]!;
    const p0 = closeOn(input.closes, prev.createdOn);
    const p1 = closeOn(input.closes, next.createdOn);
    if (!p0 || !p1 || !p0.greaterThan(0)) continue;
    const f = fall(p0, p1);
    if (f.lessThan(toDecimal(t.thesisFall))) continue;
    if (informationBetween(input.information, prev.createdOn, next.createdOn, NEW_INFORMATION_KINDS).length > 0) continue;
    flags.push({
      kind: "thesis_after_fall",
      on: next.createdOn,
      message: `Version ${next.versionNumber} of your reasons was written after the price fell ${pct(f)} (${p0.toString()} to ${p1.toString()}) since v${prev.versionNumber}, with no new research, case against or valuation in between.`,
      records: [prev.id, next.id],
    });
  }

  // Conviction raised between thesis versions with nothing new to justify it.
  for (let i = 1; i < theses.length; i++) {
    const prev = theses[i - 1]!;
    const next = theses[i]!;
    if (!prev.conviction || !next.conviction || next.conviction <= prev.conviction) continue;
    if (informationBetween(input.information, prev.createdOn, next.createdOn, NEW_INFORMATION_KINDS).length > 0) continue;
    flags.push({
      kind: "conviction_without_evidence",
      on: next.createdOn,
      message: `Conviction went from ${prev.conviction} to ${next.conviction} of 5 in thesis v${next.versionNumber}, with no new research, case against or valuation since v${prev.versionNumber} (${prev.createdOn}).`,
      records: [prev.id, next.id],
    });
  }

  const buys = [...input.buys]
    .map((b) => ({ ...b, at: b.price ?? closeOn(input.closes, b.date) }))
    .filter((b): b is typeof b & { at: Decimal } => b.at !== null && b.at.greaterThan(0))
    .sort((a, b) => compareDates(a.date, b.date));
  for (let i = 1; i < buys.length; i++) {
    const prev = buys[i - 1]!;
    const next = buys[i]!;
    if (compareDates(prev.date, next.date) === 0) continue;
    const f = fall(prev.at, next.at);
    if (f.lessThan(toDecimal(t.averagingDownFall))) continue;
    if (informationBetween(input.information, prev.date, next.date, NEW_INFORMATION_KINDS).length > 0) continue;
    flags.push({
      kind: "averaging_down",
      on: next.date,
      message: `Bought again on ${next.date} at ${next.at.toString()}, ${pct(f)} below the buy on ${prev.date} at ${prev.at.toString()}, with no new research, case against or valuation in between.`,
      records: [prev.id, next.id],
    });
  }

  const firstBuy = buys[0];
  if (firstBuy) {
    for (const h of input.holds) {
      if (compareDates(h.decidedOn, firstBuy.date) <= 0) continue;
      const p = closeOn(input.closes, h.decidedOn);
      if (!p) continue;
      const f = fall(firstBuy.at, p);
      if (f.lessThan(toDecimal(t.holdFall))) continue;
      if (informationBetween(input.information, firstBuy.date, h.decidedOn, ["valuation"]).length > 0) continue;
      flags.push({
        kind: "holding_without_revaluing",
        on: h.decidedOn,
        message: `Decided to hold on ${h.decidedOn} with the price ${pct(f)} below the first buy (${firstBuy.at.toString()} to ${p.toString()}) and no valuation since buying. Is the purchase price the anchor?`,
        records: [firstBuy.id, h.id],
      });
    }
  }

  const c = input.concentration;
  if (c && c.weightPercent.greaterThan(c.limitPercent)) {
    const lastBuy = buys.at(-1);
    const sellSince = (input.sells ?? []).some((x) => !lastBuy || compareDates(x.decidedOn, lastBuy.date) >= 0);
    if (!sellSince) {
      flags.push({
        kind: "concentration_creep",
        on: c.asOf,
        message: `This position is ${c.weightPercent.toFixed(1)}% of the portfolio, above the ${c.limitPercent.toFixed(1)}% limit in investment policy v${c.policyVersion}, with no sell decision since ${lastBuy ? `the last buy on ${lastBuy.date}` : "it was bought"}.`,
        records: lastBuy ? [lastBuy.id] : [],
      });
    }
  }

  return flags.sort((a, b) => compareDates(a.on, b.on));
}
