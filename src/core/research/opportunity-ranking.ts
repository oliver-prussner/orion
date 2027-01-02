import type { ScoreRun } from "@/core/db/repositories/score-runs";
import {
  maxDrawdown,
  MIN_RETURNS_FOR_RISK,
  OPPORTUNITY_V2,
  riskRating,
  toDecimal,
  TRADING_DAYS_PER_YEAR,
  volatility,
  type Decimal,
  type PlainDate,
  type RiskRating,
  type StoredVerdict,
} from "@/core/finance";

/**
 * Ranking for the opportunity card (intelligence design Phase 1, D-041):
 * companies by their current opportunity score after the hard rules, with the
 * quality score beside it. Companies whose evidence is too thin to score
 * (confidence D) are listed apart so they do not vanish silently.
 */

export interface RankedOpportunity {
  readonly securityId: string;
  /** The verdict's score after hard caps; the run's total when no verdict was stored. */
  readonly score: Decimal;
  readonly capped: boolean;
  readonly action: StoredVerdict["action"] | null;
  /** Plain sentences from the hard rules; empty when none applied. */
  readonly reasons: readonly string[];
  /** False for an old run stored without a verdict (no hard rules were applied). */
  readonly rulesApplied: boolean;
  readonly opportunity: ScoreRun;
  readonly quality: ScoreRun | null;
}

export interface OpportunityRanking {
  readonly ranked: RankedOpportunity[];
  /** Companies with an opportunity run but too little evidence for a score. */
  readonly notEnoughEvidence: { securityId: string; opportunity: ScoreRun; quality: ScoreRun | null }[];
}

/**
 * The score to show and sort by everywhere: the total, or the cap when a hard
 * rule capped it (D-041). One function, so that no screen shows the uncapped
 * number beside a sentence that says it is capped.
 */
export function shownScore(run: Pick<ScoreRun, "total" | "verdict"> | null | undefined): Decimal | null {
  if (!run) return null;
  return run.verdict?.capped && run.verdict.score !== null ? toDecimal(run.verdict.score) : run.total;
}

export function rankOpportunities(latest: ReadonlyMap<string, { quality?: ScoreRun; opportunity?: ScoreRun }>): OpportunityRanking {
  const ranked: RankedOpportunity[] = [];
  const notEnoughEvidence: OpportunityRanking["notEnoughEvidence"] = [];
  for (const [securityId, runs] of latest) {
    const run = runs.opportunity;
    if (!run) continue;
    const quality = runs.quality ?? null;
    const verdict = run.verdict;
    const score = verdict ? (verdict.score === null ? null : toDecimal(verdict.score)) : run.total;
    if (run.grade === "D" || score === null) {
      notEnoughEvidence.push({ securityId, opportunity: run, quality });
      continue;
    }
    ranked.push({
      securityId,
      score,
      capped: verdict?.capped ?? false,
      action: verdict?.action ?? null,
      reasons: verdict?.reasons ?? [],
      rulesApplied: verdict !== null,
      opportunity: run,
      quality,
    });
  }
  const qualityOf = (r: RankedOpportunity) => r.quality?.total ?? toDecimal(-1);
  ranked.sort((a, b) => b.score.comparedTo(a.score) || qualityOf(b).comparedTo(qualityOf(a)) || a.securityId.localeCompare(b.securityId));
  notEnoughEvidence.sort((a, b) => a.securityId.localeCompare(b.securityId));
  return { ranked, notEnoughEvidence };
}

/** "Strongest: Expected return; weakest: Catalysts" for a score run. */
export function pillarLine(run: Pick<ScoreRun, "strongest" | "weakest" | "pillars">): string {
  const named = (key: string) => run.pillars.find((p) => p.key === key)?.label ?? key;
  return pillarNames(`Strongest: ${named(run.strongest)}; weakest: ${named(run.weakest)}`);
}

/** Puts names in place of pillar keys: picks recorded before 2 January 2027 keep "Strongest: expected_return; weakest: downside" as their reason. */
export function pillarNames(line: string): string {
  return line.replace(/(Strongest: |weakest: )([a-z_]+)(?=;|$)/g, (_, lead: string, key: string) => lead + (OPPORTUNITY_V2.pillars.find((p) => p.key === key)?.label ?? key));
}

export interface PriceRisk {
  readonly rating: RiskRating;
  readonly volatility: Decimal;
  /** Largest fall as a positive fraction (0.4 = 40%). */
  readonly largestFall: Decimal;
  readonly from: PlainDate;
  readonly to: PlainDate;
}

/**
 * Risk rating 1 to 5 from a company's own closes (D-041 risk rating, price
 * parts only): annualised volatility of daily returns and the largest fall.
 * Null with fewer than MIN_RETURNS_FOR_RISK returns. Closes must be in one
 * currency, in date order, one per trading day.
 */
export function priceRisk(closes: readonly { date: PlainDate; close: Decimal }[]): PriceRisk | null {
  const usable = closes.filter((c) => c.close.isPositive());
  if (usable.length < MIN_RETURNS_FOR_RISK + 1) return null;
  const returns = usable.slice(1).map((c, i) => ({ date: c.date, value: c.close.dividedBy(usable[i]!.close).minus(1) }));
  const vol = volatility(returns, TRADING_DAYS_PER_YEAR);
  const fall = maxDrawdown(usable.map((c) => ({ date: c.date, value: c.close }))).depth.negated();
  return { rating: riskRating({ volatility: vol, maxDrawdown: fall }), volatility: vol, largestFall: fall, from: usable[0]!.date, to: usable.at(-1)!.date };
}
