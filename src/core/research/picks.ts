import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { journalRepository } from "@/core/db/repositories/journal";
import { pickRecordsRepository, type NewPickRecord, type StoredPickRecord } from "@/core/db/repositories/pick-records";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import type * as schema from "@/core/db/schema";
import {
  addDays,
  plainDate,
  picksTrackRecord,
  PICK_PRICE_WINDOW_DAYS,
  type Decimal,
  type PickPriceFacts,
  type PicksTrackRecord,
  type PlainDate,
  priceText,
} from "@/core/finance";
import { currentThesisStates } from "@/core/theses/current";
import { pillarNames } from "./opportunity-ranking";
import { loadPriceFacts } from "./price-facts";
import { SCORE_REFRESH_TRIGGER } from "./opportunity-refresh";
import { loadOpportunityCards, PICK_HISTORY, pickStart, weeklyPicks, whyPicked, type OpportunityCard, type OpportunityCards, type WeeklyPicks } from "./opportunity-cards";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** Kill criteria of every current thesis, by security: "Pillar: criterion". */
export async function loadKillCriteria(db: Database, userId: string): Promise<Map<string, string[]>> {
  const theses = await currentThesisStates({ journal: journalRepository(db, userId), checks: thesisChecksRepository(db, userId) });
  return new Map([...theses].map(([id, t]) => [id, t.state.pillars.map((p) => `${p.pillar.title}: ${p.pillar.killCriteria}`)]));
}

/** The opportunity cards and this week's picks from them (one ranking for the Dashboard, briefing and record). */
export async function loadWeeklyPicks(db: Database, userId: string, today: PlainDate): Promise<OpportunityCards & WeeklyPicks> {
  const cards = await loadOpportunityCards(db, userId, today, await loadKillCriteria(db, userId));
  return { ...cards, ...weeklyPicks(cards.cards) };
}

/** A company that Orion's own daily scoring, not a score the user saved, has just turned into a pick. */
export interface NewPick {
  readonly securityId: string;
  readonly since: string;
  readonly score: string;
  readonly price: string | null;
}

/** A pick older than this many days is no longer news. */
export const NEW_PICK_DAYS = 7;

/** This week's picks that became one in the last NEW_PICK_DAYS because the price, valuation or quality score moved. */
export async function loadNewPicks(db: Database, userId: string, today: PlainDate): Promise<NewPick[]> {
  const { picks } = await loadWeeklyPicks(db, userId, today);
  const runs = scoreRunsRepository(db, userId);
  const found = await Promise.all(
    picks.map(async (p): Promise<NewPick[]> => {
      const history = await runs.history(p.securityId, "opportunity", PICK_HISTORY);
      const start = pickStart(history, history.length < PICK_HISTORY);
      if (!start || start.trigger !== SCORE_REFRESH_TRIGGER || start.asOf < addDays(today, -NEW_PICK_DAYS)) return [];
      return [{ securityId: p.securityId, since: start.asOf, score: p.score.toFixed(0), price: p.price ? `${priceText(p.price.close, p.price.currency)} on ${p.price.date}` : null }];
    }),
  );
  return found.flat();
}

/** Monday of the week `day` falls in. */
export function mondayOf(day: PlainDate): PlainDate {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}

/**
 * What a pick is measured against (D-052): an index fund on the pick's own
 * market, in the same currency. Other markets have none and are measured on
 * their own return only.
 */
export const PICK_BENCHMARKS: Readonly<Record<string, { exchangeCode: string; ticker: string; name: string; currency: string; label: string }>> = {
  ASX: { exchangeCode: "ASX", ticker: "STW", name: "SPDR S&P/ASX 200 Fund", currency: "AUD", label: "ASX 200 (STW)" },
  NYSE: { exchangeCode: "NYSE", ticker: "SPY", name: "SPDR S&P 500 ETF Trust", currency: "USD", label: "S&P 500 (SPY)" },
  NASDAQ: { exchangeCode: "NYSE", ticker: "SPY", name: "SPDR S&P 500 ETF Trust", currency: "USD", label: "S&P 500 (SPY)" },
};

/** Turns picks into rows to record; a pick without a price cannot be measured and is left out. */
export function pickRecordsFrom(
  picks: readonly OpportunityCard[],
  benchmarkFor: (securityId: string) => { securityId: string; label: string } | null,
): NewPickRecord[] {
  return picks.flatMap((c, i) => {
    if (!c.price || !c.action || !c.price.close.greaterThan(0)) return [];
    const benchmark = benchmarkFor(c.securityId);
    return [
      {
        rank: i + 1,
        securityId: c.securityId,
        followed: c.followed,
        opportunityScore: c.score,
        action: c.action,
        confidence: c.confidence,
        price: c.price.close,
        priceDate: c.price.date,
        currency: c.price.currency,
        buyBelow: c.buyBelow && c.buyBelow.currency === c.price.currency ? c.buyBelow.price : null,
        riskRating: c.risk?.rating.rating ?? null,
        topReason: whyPicked(c),
        bearCase: c.bearCase?.summary ?? null,
        killCriterion: c.provenWrong[0] ?? null,
        benchmarkSecurityId: benchmark?.securityId ?? null,
        benchmarkLabel: benchmark?.label ?? null,
      },
    ];
  });
}

/**
 * Records this week's picks for a user once (D-052), with their price, score,
 * buy-below price, reason, bear case and kill criterion as they stand today.
 * Returns how many were recorded (0 when the week is already recorded or there
 * are no picks).
 */
export async function recordWeeklyPicks(db: Database, userId: string, day: PlainDate): Promise<number> {
  const repo = pickRecordsRepository(db, userId);
  const weekOf = mondayOf(day);
  if (await repo.hasWeek(weekOf)) return 0;
  const { picks } = await loadWeeklyPicks(db, userId, day);
  if (picks.length === 0) return 0;
  const master = securityMasterRepository(db);
  const listings = await master.findByIdsWithExchange(picks.map((p) => p.securityId));
  const benchmarks = new Map<string, { securityId: string; label: string }>();
  for (const exchangeCode of new Set([...listings.values()].map((l) => l.exchangeCode))) {
    const b = PICK_BENCHMARKS[exchangeCode];
    if (!b) continue;
    const row = await master.ensure({ exchangeCode: b.exchangeCode, ticker: b.ticker, name: b.name, type: "etf", currency: b.currency }, userId, "Benchmark for Orion's picks");
    benchmarks.set(exchangeCode, { securityId: row.id, label: b.label });
  }
  const rows = pickRecordsFrom(picks, (id) => {
    const exchange = listings.get(id)?.exchangeCode;
    return exchange ? (benchmarks.get(exchange) ?? null) : null;
  });
  return repo.recordWeek(weekOf, rows);
}

export interface PicksTrackRecordView extends PicksTrackRecord {
  readonly firstWeek: PlainDate | null;
  readonly records: readonly StoredPickRecord[];
}

/** The track record of every recorded pick, measured on stored prices and corporate actions. */
export async function loadPicksTrackRecord(db: Database, userId: string, today: PlainDate): Promise<PicksTrackRecordView> {
  const records = await pickRecordsRepository(db, userId).list();
  if (records.length === 0) return { picks: 0, horizons: picksTrackRecord([], today, emptyFacts()).horizons, misses: [], firstWeek: null, records };
  const ids = [...new Set(records.flatMap((r) => [r.securityId, ...(r.benchmarkSecurityId ? [r.benchmarkSecurityId] : [])]))];
  const from = addDays(records.map((r) => r.entryDate).reduce((a, b) => (a < b ? a : b)), -PICK_PRICE_WINDOW_DAYS);
  const facts = await loadPriceFacts(db, ids, from, today);
  return { ...picksTrackRecord(records, today, facts), firstWeek: plainDate(records[0]!.weekOf), records };
}

function emptyFacts(): PickPriceFacts {
  return { closes: new Map(), splits: new Map(), dividends: new Map(), read: new Map() };
}

/** How many misses the summary lists. */
export const PICK_MISSES_SHOWN = 5;

const percent = (d: Decimal | null, signed = true) => (d === null ? null : `${signed && d.greaterThanOrEqualTo(0) ? "+" : ""}${d.times(100).toFixed(1)}%`);

export interface PicksTrackRecordSummary {
  readonly picks: number;
  readonly firstWeek: string | null;
  readonly horizons: readonly {
    readonly months: number;
    readonly measured: number;
    readonly compared: number;
    readonly hits: number;
    readonly hitRate: string | null;
    readonly averageReturn: string | null;
    readonly averageBenchmarkReturn: string | null;
    readonly averageExcess: string | null;
    readonly pending: number;
    readonly missingPrice: number;
  }[];
  readonly misses: readonly {
    readonly code: string;
    readonly name: string;
    readonly securityId: string;
    readonly weekOf: string;
    readonly months: number;
    readonly pickReturn: string;
    readonly benchmarkReturn: string | null;
    readonly benchmarkLabel: string | null;
    readonly excess: string | null;
    readonly topReason: string;
    readonly bearCase: string | null;
    readonly provenWrongIf: string | null;
  }[];
}

/** Plain, serialisable figures for the Dashboard, briefing and connector. */
export function picksTrackRecordSummary(view: PicksTrackRecordView): PicksTrackRecordSummary {
  const names = new Map(view.records.map((r) => [r.id, r.name]));
  return {
    picks: view.picks,
    firstWeek: view.firstWeek,
    horizons: view.horizons.map((h) => ({
      months: h.months,
      measured: h.measured,
      compared: h.compared,
      hits: h.hits,
      hitRate: h.hitRate === null ? null : `${h.hitRate.times(100).toFixed(0)}%`,
      averageReturn: percent(h.averageReturn),
      averageBenchmarkReturn: percent(h.averageBenchmarkReturn),
      averageExcess: h.averageExcess === null ? null : `${percent(h.averageExcess)!.replace("%", "")} points`,
      pending: h.pending,
      missingPrice: h.missingPrice,
    })),
    misses: view.misses.slice(0, PICK_MISSES_SHOWN).map((m) => ({
      code: m.pick.code,
      name: names.get(m.pick.id) ?? m.pick.code,
      securityId: m.pick.securityId,
      weekOf: m.pick.weekOf,
      months: m.months,
      pickReturn: percent(m.pickReturn)!,
      benchmarkReturn: percent(m.benchmarkReturn),
      benchmarkLabel: m.pick.benchmarkLabel,
      excess: m.excess === null ? null : `${percent(m.excess)!.replace("%", "")} points`,
      topReason: pillarNames(m.pick.topReason),
      bearCase: m.pick.bearCase,
      provenWrongIf: m.pick.provenWrongIf,
    })),
  };
}

/** One sentence for headlines: the longest horizon with a comparison, else how many picks are waiting. */
export function trackRecordLine(s: PicksTrackRecordSummary): string | null {
  if (s.picks === 0) return null;
  const best = [...s.horizons].reverse().find((h) => h.compared > 0);
  if (!best) return `Picks track record: ${s.picks} recorded since ${s.firstWeek}; the first are measured 3 months after they were picked.`;
  return `Picks track record (${best.months} months): ${best.hits} of ${best.compared} beat their benchmark (${best.hitRate}), average ${best.averageReturn} against ${best.averageBenchmarkReturn}.`;
}
