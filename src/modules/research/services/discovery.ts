import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { pricesRepository } from "@/core/db/repositories/prices";
import { researchRepository } from "@/core/db/repositories/research";
import { securityMasterRepository, type SecurityRow } from "@/core/db/repositories/securities";
import { sectorsRepository, type Sector } from "@/core/db/repositories/sectors";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import type * as schema from "@/core/db/schema";
import { RATIO_DEFINITIONS, type PlainDate, type RatioMeasure } from "@/core/finance";
import { portfolioSnapshot } from "@/core/portfolio";
import { coverageTier, runScreen, type Coverage, type ScreenCriterion, type ScreenResult, type ScreenRow, type ScreenValue } from "@/core/research/discovery";
import { notACompany, type NotACompany } from "@/core/research/not-a-company";
import { figuresFromStatements } from "@/core/statements/figures";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface ScreenField {
  readonly code: string;
  readonly label: string;
  readonly measure: RatioMeasure;
  readonly definition: string;
}

/** Fields a screen can use: Orion's own valuation figures, then every standard ratio from stored annual statements. */
export const SCREEN_FIELDS: readonly ScreenField[] = [
  { code: "valuation_gap", label: "Gap to base-case value", measure: "ratio", definition: "Base-case value per share in your latest valuation / latest close - 1 (same currency only)." },
  { code: "expected_return_3y", label: "Expected yearly return, 3 years", measure: "ratio", definition: "Probability-weighted expected yearly return over 3 years from your latest valuation." },
  { code: "downside_to_upside", label: "Downside to upside", measure: "multiple", definition: "Fall to the bear value / rise to the bull value, from your latest valuation." },
  ...RATIO_DEFINITIONS.map(({ code, label, measure, definition }) => ({ code, label: `${label} (latest year)`, measure, definition })),
];
export const SCREEN_FIELD_CODES: ReadonlySet<string> = new Set(SCREEN_FIELDS.map((f) => f.code));

export interface DiscoveryEntry {
  readonly security: SecurityRow & { exchangeCode: string };
  readonly coverage: Coverage;
  readonly held: boolean;
  readonly watched: boolean;
  readonly sector: Sector | null;
}

export interface Discovery {
  readonly entries: readonly DiscoveryEntry[];
  /** Sectors of current holdings. */
  readonly heldSectors: ReadonlySet<Sector>;
  /** Screen results in order, when criteria were given. */
  readonly screen: readonly ScreenResult[] | null;
  /** True when the security master has more active listings than discovery reads. */
  readonly truncated: boolean;
  /** Listings left out because they are not companies (D-063), by kind; one ollie holds, watches or has worked on is never left out. */
  readonly leftOut: ReadonlyMap<NotACompany, number>;
}

/** Most active listings discovery reads at once (every ASX listing is about 2,000). */
export const DISCOVERY_LIMIT = 20_000;

const none = (reason: string): ScreenValue => ({ value: null, reason });

/** Coverage tiers for every active security Orion knows, and a screen over them when criteria are given (issue #203). */
export async function loadDiscovery(db: Database, userId: string, today: PlainDate, criteria: readonly ScreenCriterion[]): Promise<Discovery> {
  const [listed, snapshot, watchlists] = await Promise.all([
    securityMasterRepository(db).listActive(DISCOVERY_LIMIT),
    portfolioSnapshot(db, userId, today),
    watchlistsRepository(db, userId).listWatchlists(),
  ]);
  const allIds = listed.map((s) => s.id);
  const truncated = listed.length >= DISCOVERY_LIMIT;
  const held = new Set<string>();
  for (const a of snapshot.accounts) for (const h of a.valuation?.holdings ?? []) if (h.quantity.greaterThan(0)) held.add(h.securityId);
  const watched = new Set<string>();
  const items = await Promise.all(watchlists.map((w) => watchlistsRepository(db, userId).listItems(w.id)));
  for (const list of items) for (const i of list) watched.add(i.security.id);

  const [status, values, returns, sectors] = await Promise.all([
    researchRepository(db, userId).statusBySecurity(allIds, today),
    valuationsRepository(db, userId).latestIntrinsicValues(),
    valuationsRepository(db, userId).latestExpectedReturns(),
    sectorsRepository(db, userId).forSecurities(allIds),
  ]);

  const leftOut = new Map<NotACompany, number>();
  const universe = listed.filter((s) => {
    const kind = notACompany(s.name);
    if (!kind || held.has(s.id) || watched.has(s.id) || (status.get(s.id)?.status ?? "none") !== "none" || values.has(s.id)) return true;
    leftOut.set(kind, (leftOut.get(kind) ?? 0) + 1);
    return false;
  });
  const ids = universe.map((s) => s.id);

  const entries = universe.map((security): DiscoveryEntry => {
    const s = status.get(security.id)?.status;
    const coverage = coverageTier({
      held: held.has(security.id),
      watched: watched.has(security.id),
      publishedResearch: s === "published" || s === "review_due",
      valued: values.has(security.id),
    });
    return { security, coverage, held: held.has(security.id), watched: watched.has(security.id), sector: sectors.get(security.id) ?? null };
  });
  const heldSectors = new Set([...held].map((id) => sectors.get(id)).filter((s): s is Sector => s !== undefined));
  if (criteria.length === 0) return { entries, heldSectors, screen: null, truncated, leftOut };

  const needsRatios = criteria.some((c) => !["valuation_gap", "expected_return_3y", "downside_to_upside"].includes(c.field));
  const statementsRepo = financialStatementsRepository(db);
  const withStatements = needsRatios ? new Set(await statementsRepo.securitiesWithAnnualStatements()) : new Set<string>();
  const ratiosBySecurity = new Map<string, Map<string, ScreenValue>>();
  await Promise.all(
    ids
      .filter((id) => withStatements.has(id))
      .map(async (id) => {
        const { periods, ratios } = figuresFromStatements(await statementsRepo.listForSecurity(id, { periodLength: "annual" }));
        const latest = periods.at(-1);
        const map = new Map<string, ScreenValue>();
        for (const r of ratios) {
          if (r.fiscalPeriodEnd !== latest?.periodEnd) continue;
          map.set(r.metric, r.value === null ? none(r.reason ?? "Not available") : { value: r.value, note: `${r.fiscalPeriod}${r.currency ? `, ${r.currency}` : ""}` });
        }
        ratiosBySecurity.set(id, map);
      }),
  );
  const closes = await pricesRepository(db).latestCloses([...values.keys()], today);

  const rows: ScreenRow[] = universe.map((security) => {
    const map = new Map<string, ScreenValue>(ratiosBySecurity.get(security.id) ?? []);
    for (const f of RATIO_DEFINITIONS) if (!map.has(f.code)) map.set(f.code, none(withStatements.has(security.id) ? "Not in the latest statements" : "No annual statements stored"));
    const value = values.get(security.id);
    const close = closes.get(security.id);
    if (!value) map.set("valuation_gap", none("No valuation"));
    else if (!close) map.set("valuation_gap", none("No stored price"));
    else if (close.currency !== value.currency) map.set("valuation_gap", none(`Valued in ${value.currency}, priced in ${close.currency}`));
    else map.set("valuation_gap", { value: value.valuePerShare.dividedBy(close.close).minus(1), note: `close ${close.date}` });
    const r = returns.get(security.id);
    const three = r?.expectedYearlyReturn?.[3];
    map.set("expected_return_3y", three ? { value: three, note: `valuation v${r!.versionNumber}` } : none(r ? "Latest valuation has no probabilities or price" : "No valuation"));
    map.set("downside_to_upside", r?.downsideToUpside ? { value: r.downsideToUpside, note: `valuation v${r.versionNumber}` } : none(r ? "Latest valuation has no price or upside" : "No valuation"));
    return { securityId: security.id, values: map };
  });
  return { entries, heldSectors, screen: runScreen(rows, criteria, SCREEN_FIELD_CODES), truncated, leftOut };
}
