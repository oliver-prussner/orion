import { toDecimal } from "@/core/finance";
import { PRESCREEN_TEMPLATE } from "./prescreen";

const PILLARS = new Map(PRESCREEN_TEMPLATE.pillars.map((p) => [p.key, p.label.toLowerCase()]));
const pillar = (key: string) => PILLARS.get(key) ?? key.replaceAll("_", " ");
const REPORTS: Record<string, string> = { "10-K": "annual report", "20-F": "annual report", "10-Q": "quarterly report" };
const grouped = (n: string) => n.replace(/\B(?=(\d{3})+$)/g, ",");

/**
 * A stored signal in the words the screens use. Signals keep the exact text
 * they were recorded with (template keys, form numbers, "CY2025"), so it is
 * put into plain words when shown, never rewritten. Dates are the caller's. Pure.
 */
export function readableSignal(summary: string): string {
  return summary
    .replace(
      /^Ranked (\d+) of (\d+) US companies on Orion's discovery pre-screen: ([\d.]+)\/100 \(confidence [A-D], (\d+) of (\d+) factors measured\) from CY(\d{4}) SEC figures\./,
      (_, rank: string, of: string, score: string, measured: string, factors: string, year: string) =>
        `Ranked ${grouped(rank)} of ${grouped(of)} US companies on its ${year} accounts, scoring ${score.replace(/\.0$/, "")} out of 100${measured === factors ? "" : ` with ${measured} of ${factors} figures known`}.`,
    )
    .replace(/\bFree cash flow \/ net income (\d[\d,]*\.\d)%/, (_, share: string) => `Free cash flow ${share}% of profit`)
    .replace(/\bRevenue growth, latest year (-?)(\d[\d,]*\.\d)%/, (_, sign: string, growth: string) => `Sales ${sign ? "fell" : "grew"} ${growth}% in the latest year`)
    .replace(/\bDebt to equity 0\.00x/, "Little or no debt")
    .replace(/\bDebt to equity (\d+\.\d+)x/, "Debt $1 times equity")
    .replace(/Strongest: (\w+); weakest: (\w+)\./, (_, best: string, worst: string) => `Strongest on ${pillar(best)}, weakest on ${pillar(worst)}.`)
    .replace(/ \("(NT 10-[KQ]|NT 20-F)[^"]*"\)/, " (form $1)")
    .replace(/^NT (10-[KQ]|20-F): late filing notice: the \1 will be late \(([^)]*)\)/, (_, form: string, when: string) => `Its ${REPORTS[form]} will be late (NT ${form}). Announced ${when.replace(", released ", ", ")}`)
    .replace(/^The (10-[KQ]|20-F) filed /, (_, form: string) => `The ${REPORTS[form]} (${form}) filed `)
    .replace(/uses ([\d.]+) cautious words per 10,000, against ([\d.]+) a year/, (_, after: string, before: string) => `uses ${toDecimal(after).toFixed(0)} cautious words in every 10,000, against ${toDecimal(before).toFixed(0)} a year`)
    .replace(/US\$ (?=\d)/g, "US$")
    .replace(/(^|[\s(])-(?=\d[\d.]*%)/g, "$1\u2212");
}

/**
 * What a signal's first date is. A notice has the day it was published. A
 * signal read from accounts has only the day the figures run to, and the
 * accounts came out weeks later, so it must not be called the day it was known.
 * An ASX pre-screen ("Discovery pre-screen 70.0/100") does keep the day.
 */
export function firstDateIs(signal: { readonly kind: string; readonly summary: string }): "published" | "figures_end" {
  const fromAccounts = signal.kind === "quarter_turned_up" || signal.kind === "quarter_turned_down" || signal.kind === "discovery_inflection" || (signal.kind === "discovery_prescreen" && signal.summary.startsWith("Ranked "));
  return fromAccounts ? "figures_end" : "published";
}
