/**
 * Event triage (Stage D, issue #201): rates each new event for materiality and
 * matches it to the thesis pillars it may touch, with the reason for each.
 * Rules only; an AI rating can be added later behind the AI gateway. Pure and
 * deterministic, so the rules can be tested and later scored against ollie's
 * alert ratings (proof gate, D-033).
 */

export type Materiality = "info" | "notable" | "material";
export type EventCategory = "results" | "periodic_report" | "dividend" | "capital" | "takeover" | "guidance" | "governance" | "ownership" | "other";
export type EventKind = "announcement" | "filing" | "insider_trade" | "short_position" | "macro_release" | "shared_link" | "public_record";

export interface TriageEvent {
  readonly kind: EventKind;
  readonly category: EventCategory;
  readonly title: string;
  /** What the source said (e.g. ASX price-sensitive flag), when it said anything. */
  readonly sourceMateriality: Materiality | null;
}

export interface TriagePillar {
  readonly title: string;
  readonly killCriteria: string;
  readonly indicatorLabels: readonly string[];
}

/** What ollie has to do with one security the event is linked to. */
export interface TriageSecurity {
  readonly securityId: string;
  readonly ticker: string;
  readonly held: boolean;
  readonly onWatchlist: boolean;
  /** Pillars of the current thesis; empty when there is no structured thesis. */
  readonly pillars: readonly TriagePillar[];
}

export interface PillarMatch {
  readonly securityId: string;
  readonly pillarIndex: number;
  readonly pillarTitle: string;
  /** True when the match is on the pillar's kill criteria, not only its subject. */
  readonly killCriteria: boolean;
  readonly why: string;
}

export interface Triage {
  readonly materiality: Materiality;
  readonly reasons: readonly string[];
  readonly matches: readonly PillarMatch[];
}

const RANK: Record<Materiality, number> = { info: 0, notable: 1, material: 2 };
const BY_RANK: readonly Materiality[] = ["info", "notable", "material"];
const higher = (a: Materiality, b: Materiality) => (RANK[a] >= RANK[b] ? a : b);
const lower = (m: Materiality) => BY_RANK[Math.max(0, RANK[m] - 1)]!;

/** How much each kind of event usually matters, before anything else is known. */
export const CATEGORY_MATERIALITY: Record<EventCategory, Materiality> = {
  takeover: "material",
  capital: "material",
  guidance: "material",
  results: "material",
  periodic_report: "notable",
  dividend: "notable",
  governance: "notable",
  ownership: "notable",
  other: "info",
};

const CATEGORY_WORDS: Record<EventCategory, string> = {
  takeover: "a takeover or scheme",
  capital: "a capital raising or capital change",
  guidance: "guidance",
  results: "results",
  periodic_report: "a periodic report",
  dividend: "a dividend",
  governance: "a governance change",
  ownership: "an ownership change",
  other: "other news",
};

/** Measures results and guidance speak to: a pillar whose indicators track one of these is touched by them. Indicators only, since a title such as "Funded to first production" names a goal, not a measure. */
const FINANCIAL_TOPICS = /\b(revenue|sales|margin|earnings|profit|cash|debt|cost|return|growth|ebit|ebitda|dividend|yield|capex|production|output)\b/i;

const STOP = new Set(
  "about above after again against also among and annual any are because been before being below between both but can could does down during each even every first from further have having here into just like more most much must near need next not now off once only other over own per quarter same should since some still such than that their them then there these they this those through under until very was were what when where which while will with within without would year your".split(" "),
);

/** Lower-case words of four or more letters, minus common words, with a plural "s" removed. */
export function keywords(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().match(/[a-z][a-z0-9-]{3,}/g) ?? []) {
    if (STOP.has(raw)) continue;
    out.add(raw.length > 4 && raw.endsWith("s") && !raw.endsWith("ss") ? raw.slice(0, -1) : raw);
  }
  return out;
}

const shared = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w));

export function triageEvent(event: TriageEvent, securities: readonly TriageSecurity[]): Triage {
  const reasons: string[] = [];
  let materiality = CATEGORY_MATERIALITY[event.category];
  reasons.push(`It is ${CATEGORY_WORDS[event.category]}, usually ${materiality}.`);
  if (event.sourceMateriality && RANK[event.sourceMateriality] > RANK[materiality]) {
    materiality = event.sourceMateriality;
    reasons.push(`The source marks it ${event.sourceMateriality}.`);
  }
  if (event.kind === "short_position" || event.kind === "macro_release") {
    // Background data: never more than notable on its own.
    if (materiality === "material") {
      materiality = "notable";
      reasons.push("Short positions and macro releases are background data, so at most notable on their own.");
    }
  }

  const titleWords = keywords(event.title);
  const matches: PillarMatch[] = [];
  for (const sec of securities) {
    sec.pillars.forEach((pillar, pillarIndex) => {
      const killHits = shared(titleWords, keywords(pillar.killCriteria));
      const subjectHits = shared(titleWords, keywords([pillar.title, ...pillar.indicatorLabels].join(" ")));
      const financial =
        (event.category === "results" || event.category === "guidance") && FINANCIAL_TOPICS.test(pillar.indicatorLabels.join(" "));
      if (killHits.length > 0) {
        matches.push({ securityId: sec.securityId, pillarIndex, pillarTitle: pillar.title, killCriteria: true, why: `Mentions ${killHits.map((w) => `"${w}"`).join(", ")}, from this pillar's kill criteria.` });
      } else if (subjectHits.length > 0) {
        matches.push({ securityId: sec.securityId, pillarIndex, pillarTitle: pillar.title, killCriteria: false, why: `Mentions ${subjectHits.map((w) => `"${w}"`).join(", ")}, from this pillar.` });
      } else if (financial) {
        matches.push({ securityId: sec.securityId, pillarIndex, pillarTitle: pillar.title, killCriteria: false, why: `${event.category === "results" ? "Results" : "Guidance"} update the financial measures this pillar watches.` });
      }
    });
  }

  const tickers = (pred: (s: TriageSecurity) => boolean) => securities.filter(pred).map((s) => s.ticker);
  const held = tickers((s) => s.held);
  const watched = tickers((s) => !s.held && s.onWatchlist);
  if (held.length > 0) reasons.push(`You hold ${held.join(", ")}.`);
  else if (watched.length > 0) reasons.push(`${watched.join(", ")} ${watched.length === 1 ? "is" : "are"} on a watchlist.`);
  else if (securities.length > 0) {
    materiality = lower(materiality);
    reasons.push("You neither hold nor watch the company, so it is rated one step lower.");
  }

  const kill = matches.filter((m) => m.killCriteria);
  if (kill.length > 0) {
    materiality = higher(materiality, "material");
    reasons.push(`It may touch a kill criterion: ${[...new Set(kill.map((m) => m.pillarTitle))].join("; ")}.`);
  } else if (matches.length > 0) {
    materiality = higher(materiality, "notable");
    reasons.push(`It touches thesis ${matches.length === 1 ? "pillar" : "pillars"}: ${[...new Set(matches.map((m) => m.pillarTitle))].join("; ")}.`);
  }

  return { materiality, reasons, matches };
}
