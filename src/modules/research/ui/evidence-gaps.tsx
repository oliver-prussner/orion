import Link from "next/link";
import type { Decimal } from "@/core/finance";
import { companyHref } from "@/lib/company-links";
import { ENOUGH_EVIDENCE, type EvidenceGap, type GapFiller, type Prepared, type ScoreEvidence } from "@/core/research/evidence-gaps";
import { Section, Topic, Topics } from "@/lib/ui/kit";

/** Who fills a gap, in the order to look at them. */
const GROUPS: readonly { filler: GapFiller; title: string }[] = [
  { filler: "ollie", title: "Waiting for you to save" },
  { filler: "claude_report", title: "In the annual report, for Claude to copy" },
  { filler: "claude_research", title: "For Claude to research" },
  { filler: "orion", title: "Orion is filling these" },
  { filler: "nobody", title: "Can't be known yet" },
];

/** Where ollie accepts what Claude prepared, in the order to do it: scores read the rest. */
const ACCEPT: readonly { on: Prepared; label: string; href: (securityId: string) => string }[] = [
  { on: "accounts", label: "Import the accounts", href: () => "/research/statements#drafts" },
  { on: "research", label: "Read the research", href: (id) => companyHref(id, "research") },
  { on: "valuation", label: "Check the valuation", href: (id) => `/valuation?security=${id}` },
  { on: "score", label: "See what Claude proposed", href: () => "/research/waiting#score-drafts" },
];

const percent = (d: Decimal) => `${d.times(100).toFixed(0)}%`;
const worth = (gaps: readonly EvidenceGap[]) => gaps.reduce((sum, g) => sum + g.points.toNumber(), 0).toFixed(0);

/** How far the evidence goes, and how far it will once what waits is saved. */
function standing(e: ScoreEvidence, drafted: Decimal | undefined): string {
  const name = e.kind === "quality" ? "quality score" : "opportunity score";
  // The drafts themselves say best what accepting them gives; `next` counts only what is ready without them.
  const next = drafted?.greaterThan(e.next) ? drafted : e.next;
  const after = next.greaterThan(e.now) ? ` That becomes ${percent(next)} once everything ready is saved.` : "";
  const enough = e.now.greaterThanOrEqualTo(ENOUGH_EVIDENCE) ? "" : ` A score needs ${percent(ENOUGH_EVIDENCE)}.`;
  return `${percent(e.now)} of the ${name} is backed by evidence.${enough}${after}`;
}

/** What each score still lacks and who fills it (D-084). Nothing when every fact is known. */
export function EvidenceGaps({ securityId, scores, drafted }: { securityId: string; scores: readonly (ScoreEvidence | null)[]; drafted?: Partial<Record<ScoreEvidence["kind"], Decimal>> }) {
  const open = scores.filter((s): s is ScoreEvidence => s !== null && s.gaps.length > 0);
  if (open.length === 0) return null;
  return (
    <Section title="What's missing" id="evidence-gaps">
      <div className="flex flex-col gap-5">
        {open.map((e) => (
          <div key={e.kind} className="flex flex-col gap-2.5">
            <p className="text-[0.9375rem] text-muted">{standing(e, drafted?.[e.kind])}</p>
            <Topics>
              {GROUPS.map(({ filler, title }) => ({ filler, title, gaps: e.gaps.filter((g) => g.filler === filler) }))
                .filter(({ gaps }) => gaps.length > 0)
                .map(({ filler, title, gaps }) => (
                  <Topic key={filler} id={`${e.kind}-gaps-${filler.replace("_", "-")}`} title={title} answer={`${gaps.length} ${gaps.length === 1 ? "fact" : "facts"}, worth ${worth(gaps)} of 100`} waits={filler === "ollie"}>
                    <ul className="flex flex-col gap-3 text-sm">
                      {gaps.map((g) => (
                        <li key={g.key} className="border-l-2 border-border pl-3">
                          <span className="flex items-baseline justify-between gap-3">
                            <span>{g.label}</span>
                            <span className="figure shrink-0">{g.points.toDecimalPlaces(1).toString()}</span>
                          </span>
                          <span className="mt-0.5 block text-muted">{g.why}</span>
                        </li>
                      ))}
                    </ul>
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
