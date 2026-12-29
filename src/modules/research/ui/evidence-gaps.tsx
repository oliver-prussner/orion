import Link from "next/link";
import type { Decimal } from "@/core/finance";
import { companyHref } from "@/lib/company-links";
import { ENOUGH_EVIDENCE, type EvidenceGap, type GapFiller, type Prepared, type ScoreEvidence } from "@/core/research/evidence-gaps";
import { factorName, gapReason } from "@/core/research/factor-words";
import { datesInWords } from "@/lib/ui/dates";
import { Section, Topic, Topics } from "@/lib/ui/kit";

/** Who fills a gap, in the order to look at them. */
const GROUPS: readonly { filler: GapFiller; title: string }[] = [
  { filler: "ollie", title: "Waiting for you to accept" },
  { filler: "claude_report", title: "In the annual report, for Claude to copy" },
  { filler: "claude_research", title: "For Claude to research" },
  { filler: "orion", title: "Orion is filling these" },
  { filler: "not_found", title: "Looked for, no source found" },
  { filler: "nobody", title: "Can't be known yet" },
];

/** Where ollie accepts what Claude prepared, in the order to do it: scores read the rest. */
const ACCEPT: readonly { on: Prepared; label: string; href: (securityId: string) => string }[] = [
  { on: "accounts", label: "Import the accounts", href: () => "/research/statements#drafts" },
  { on: "research", label: "Read the research", href: (id) => companyHref(id, "research") },
  { on: "valuation", label: "Check the valuation", href: (id) => `/valuation?security=${id}` },
  { on: "score", label: "See what Claude proposed", href: (id) => `/research/waiting#company-${id}` },
];

const percent = (d: Decimal) => `${d.times(100).toFixed(0)}%`;
const worth = (gaps: readonly EvidenceGap[]) => gaps.reduce((sum, g) => sum + g.points.toNumber(), 0).toFixed(0);

/** How far the evidence goes, and how far it will once what waits is saved. */
function standing(e: ScoreEvidence): string {
  const name = e.kind === "quality" ? "quality score" : "opportunity score";
  const after = e.next.greaterThan(e.now) ? ` That becomes ${percent(e.next)} once you accept what is ready.` : "";
  const enough = e.now.greaterThanOrEqualTo(ENOUGH_EVIDENCE) ? "" : ` A score needs ${percent(ENOUGH_EVIDENCE)}.`;
  return `${percent(e.now)} of the ${name} is backed by evidence.${enough}${after}`;
}

/** Facts under the reason they are missing, so nine facts waiting on one step say it once. */
function byReason(gaps: readonly EvidenceGap[], today: string): [string, EvidenceGap[]][] {
  const groups = new Map<string, EvidenceGap[]>();
  for (const g of gaps) {
    const why = datesInWords(gapReason(g.why), today);
    groups.set(why, [...(groups.get(why) ?? []), g]);
  }
  return [...groups];
}

/** What each score still lacks and who fills it (D-084). Nothing when every fact is known. */
export function EvidenceGaps({ securityId, scores, today }: { securityId: string; today: string; scores: readonly (ScoreEvidence | null)[] }) {
  const open = scores.filter((s): s is ScoreEvidence => s !== null && s.gaps.length > 0);
  if (open.length === 0) return null;
  return (
    <Section title="What's missing" id="evidence-gaps">
      <div className="flex flex-col gap-5">
        {open.map((e) => (
          <div key={e.kind} className="flex flex-col gap-2.5">
            <p className="text-[0.9375rem] text-muted">{standing(e)}</p>
            <Topics>
              {GROUPS.map(({ filler, title }) => ({ filler, title, gaps: e.gaps.filter((g) => g.filler === filler) }))
                .filter(({ gaps }) => gaps.length > 0)
                .map(({ filler, title, gaps }) => (
                  <Topic key={filler} id={`${e.kind}-gaps-${filler.replace("_", "-")}`} title={title} answer={`${gaps.length} ${gaps.length === 1 ? "fact" : "facts"}, worth ${worth(gaps)} of 100`} waits={filler === "ollie"}>
                    <div className="flex flex-col gap-4 text-sm">
                      {byReason(gaps, today).map(([why, facts]) => (
                        <div key={why} className="flex flex-col gap-1.5">
                          <p className="text-muted">{why}</p>
                          <ul className="flex flex-col gap-1.5 border-l-2 border-border pl-3">
                            {facts.map((g) => (
                              <li key={g.key} className="flex items-baseline justify-between gap-3">
                                <span>{factorName(g.key, g.label)}</span>
                                <span className="figure shrink-0">{g.points.toDecimalPlaces(1).toString()}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                    {ACCEPT.filter(({ on }) => gaps.some((g) => g.waitsOn === on)).map(({ on, label, href }) => (
                      <Link key={on} href={href(securityId)} className="mr-5 inline-flex min-h-11 items-center font-semibold underline">
                        {label}
                      </Link>
                    ))}
                  </Topic>
                ))}
            </Topics>
          </div>
        ))}
      </div>
    </Section>
  );
}
