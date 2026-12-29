import { PRESCREEN_TEMPLATE } from "./prescreen";

const PILLARS = new Map(PRESCREEN_TEMPLATE.pillars.map((p) => [p.key, p.label.toLowerCase()]));
const pillar = (key: string) => PILLARS.get(key) ?? key.replaceAll("_", " ");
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
    .replace(/Strongest: (\w+); weakest: (\w+)\./, (_, best: string, worst: string) => `Strongest on ${pillar(best)}, weakest on ${pillar(worst)}.`)
    .replace(/ \("(NT 10-[KQ]|NT 20-F)[^"]*"\)/, " (form $1)")
    .replace(/US\$ (?=\d)/g, "US$")
    .replace(/(^|[\s(])-(?=\d[\d.]*%)/g, "$1\u2212");
}
