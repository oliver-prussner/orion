import { addDays, daysBetween, plainDate, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { secFrameKey, type SecFiling } from "@/core/marketdata";
import { interestRead, latestCompleteYear, universeCompanyFigures, universeStoredPeriods, universeSyncRequests, type UniverseFigure } from "@/core/research/universe";
import type { IdeasRepository } from "@/core/db/repositories/ideas";
import type { SecurityMasterRepository } from "@/core/db/repositories/securities";
import type { UniverseCompany, UniverseRepository } from "@/core/db/repositories/universe";
import { DISCOVERY_CANDIDATES, prescreenCompany, prescreenFitsIndustry, prescreenValueLines, rankPrescreens, type PrescreenResult } from "@/core/research/prescreen";
import { TRUST_WINDOW_DAYS, unreliableAccounts } from "@/core/research/filing-trust";
import { inflectionSignal, prescreenSignal } from "@/core/research/signals";
import { INFLECTION_LABELS, INSIDER_LOOKBACK_DAYS, inflectionCompany, rankInflections, withInsiderBuying, type InflectionResult } from "@/core/research/inflection";
import { ensureUniverseSecurity, universeListing } from "@/core/research/universe-listing";
import { PermanentJobError, type JobHandler } from "../runner";
import { isFirstSaturday } from "./sync-universe";

export const RANK_UNIVERSE_JOB = "rank-universe";
/** The search waits while more than this share of SEC's figures is unread. */
const MAX_FRAMES_MISSING = 0.1;
/**
 * At most this many companies turning up are opened a run, on top of the
 * pre-screen's. Off (0) since the 2026-12-19 backtest (D-050): the companies the
 * screen would flag did worse than average two years on. The checks still run
 * and are counted (`turning`), so the rule can be revisited with evidence.
 */
export const INFLECTION_CANDIDATES = 0;
/** A monthly run this soon after the last one is skipped, so a first run made mid-month is not followed by another batch days later. */
export const MIN_DAYS_BETWEEN_RUNS = 21;
/** With fewer found companies than this still to be researched, the search runs that morning instead of waiting for the month. */
export const REFILL_BELOW = 8;
/** Form 4 look-ups for insider buying are made for at most this many of the best flagged companies a run. */
export const INSIDER_LOOKUPS = 30;

/** Companies looked up at SEC a run, so a list full of banks cannot turn into hundreds of SEC calls. */
export const COMPANY_LOOKUPS = 60;

const SOURCE = "SEC XBRL frames (free), Orion ratio library";

/** Every company's pre-screen from the stored universe figures, best first. */
export function prescreenUniverse(figures: readonly UniverseFigure[], years: readonly number[], asOf: PlainDate): PrescreenResult[] {
  const byCik = new Map<string, UniverseFigure[]>();
  for (const f of figures) byCik.set(f.cik, [...(byCik.get(f.cik) ?? []), f]);
  const interestKnown = interestRead(figures, Math.max(...years));
  const results: PrescreenResult[] = [];
  for (const [cik, list] of byCik) {
    const r = prescreenCompany(universeCompanyFigures(cik, list, years, { interestKnown }), asOf, SOURCE);
    if (r) results.push(r);
  }
  return rankPrescreens(results);
}

/** Every company's inflection checks on three years of stored universe figures, most checks passed first (flagged ones only). */
export function inflectionUniverse(figures: readonly UniverseFigure[], latestYear: number, asOf: PlainDate): InflectionResult[] {
  const byCik = new Map<string, UniverseFigure[]>();
  for (const f of figures) byCik.set(f.cik, [...(byCik.get(f.cik) ?? []), f]);
  const results: InflectionResult[] = [];
  for (const [cik, list] of byCik) {
    const r = inflectionCompany(cik, universeCompanyFigures(cik, list, [latestYear - 2, latestYear - 1, latestYear]).periods, asOf);
    if (r) results.push(r);
  }
  return rankInflections(results);
}

/**
 * Monthly discovery (issue #203, intelligence design Phase 1): after the
 * universe sync on the first Saturday of the month, pre-screens every US filer
 * and opens the best companies each user does not already hold, watch or have
 * in the idea pipeline as spotted ideas (signal "discovery_prescreen"), at
 * most DISCOVERY_CANDIDATES a run. A company is signalled once per figures year.
 * Until the search has found anyone it runs on any day, so a new Orion does not
 * wait up to a month for its first companies. It also runs for a user whose
 * found companies are nearly all researched (REFILL_BELOW, D-088). A company
 * that told SEC in the past year that a report would be late, or that past
 * figures are withdrawn, is passed over: the search rests on those figures (D-128).
 */
export function rankUniverseHandler(deps: {
  universe: Pick<UniverseRepository, "figures" | "companies">;
  users: () => Promise<string[]>;
  ideasFor: (userId: string) => Pick<IdeasRepository, "recordSignal" | "pipeline">;
  followed: (userId: string) => Promise<Set<string>>;
  securities: Pick<SecurityMasterRepository, "ensure" | "findActive">;
  /** The day of the last run that found a company, for any user; null when there has been none. */
  lastFoundOn: () => Promise<PlainDate | null>;
  /** How many companies the search found for the user that nobody has researched or decided on. Left out, the search is monthly only. */
  toResearch?: (userId: string) => Promise<number>;
  /** Listings ("NASDAQ:ABC") Claude looked at lately and passed over, so the search does not bring them back. Left out, none. */
  passedOver?: (userId: string, day: PlainDate) => Promise<ReadonlySet<string>>;
  /** SEC frames read so far (secFrameKey), so a search never runs on half-loaded figures. Left out, the check is skipped. */
  framesRead?: () => Promise<ReadonlySet<string>>;
  /** On-market insider purchases (US dollars, not under a plan) since the day, from SEC Form 4; null when not readable. Left out, the check is skipped. */
  insiderBuys?: (cik: string, since: PlainDate) => Promise<Decimal | null>;
  /** The company's SIC code from SEC; null when SEC gives none or could not be read, and the company is then kept. Left out, the check is skipped. */
  industryOf?: (cik: string) => Promise<string | null>;
  /** The company's SEC filings since the day; null when they could not be read, and the company is then kept. Left out, the check is skipped. */
  filingsOf?: (cik: string, since: PlainDate) => Promise<readonly SecFiling[] | null>;
  /** Companies turning up opened a run; defaults to INFLECTION_CANDIDATES (off). */
  inflectionCandidates?: number;
  anyDay?: boolean;
}): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError("rank-universe payload needs a day (YYYY-MM-DD)");
    const day = plainDate(payload.day);
    let users = await deps.users();
    if (!deps.anyDay) {
      const last = await deps.lastFoundOn();
      const tooSoon = last !== null && last !== day && daysBetween(last, day) < MIN_DAYS_BETWEEN_RUNS;
      if (last !== null && (!isFirstSaturday(day) || tooSoon)) {
        const { toResearch } = deps;
        const waiting = toResearch ? await Promise.all(users.map(toResearch)) : users.map(() => REFILL_BELOW);
        users = users.filter((_, n) => waiting[n]! < REFILL_BELOW);
        if (users.length === 0) {
          return { day, skipped: tooSoon ? `The last search was on ${last}; the next is the first Saturday of next month, or once fewer than ${REFILL_BELOW} found companies wait for research.` : `Runs on the first Saturday of each month, or once fewer than ${REFILL_BELOW} found companies wait for research.` };
        }
      }
    }

    const year = latestCompleteYear(day);
    const years = [year - 1, year];
    if (deps.framesRead) {
      const read = await deps.framesRead();
      const wanted = universeSyncRequests(year);
      const missing = wanted.filter((r) => !read.has(secFrameKey(r.concept, r.unit, r.period))).length;
      // The sync can be cut off and carry on later. A few frames may never arrive (SEC has none for a tag), so not all are needed.
      if (missing > wanted.length * MAX_FRAMES_MISSING) throw new Error(`rank-universe: ${missing} of ${wanted.length} sets of SEC figures are not read yet; waiting for sync-universe.`);
    }
    const periods = universeStoredPeriods(Math.max(...years));
    const [figures, companies] = await Promise.all([deps.universe.figures(periods), deps.universe.companies()]);
    const prescreens = prescreenUniverse(figures, years, day);
    const ranked = prescreens.map((r) => r.cik);
    const results = new Map(prescreens.map((r) => [r.cik, r]));
    const byCik = new Map<string, UniverseCompany>(companies.map((c) => [c.cik, c]));
    // Only listed companies Orion can follow count towards the rank shown.
    const isListed = (cik: string) => {
      const c = byCik.get(cik);
      return c ? universeListing(c) !== null : false;
    };
    const listed = ranked.filter(isListed);
    // Never report an empty search as done: it would hide missing tickers until next month's run.
    if (ranked.length > 0 && listed.length === 0) {
      throw new Error(`rank-universe: none of ${ranked.length} pre-screened companies has a NASDAQ or NYSE ticker stored; the ticker list (sync-universe) has not been read.`);
    }
    let inflections = inflectionUniverse(figures, year, day).filter((r) => isListed(r.cik));
    const inflectionCandidates = deps.inflectionCandidates ?? INFLECTION_CANDIDATES;
    if (deps.insiderBuys && inflectionCandidates > 0 && inflections.length > 0) {
      const lookup = deps.insiderBuys;
      const since = addDays(day, -INSIDER_LOOKBACK_DAYS);
      const bought = await ctx.step("insider-buying", async () => {
        const out: Record<string, string | null> = {};
        for (const r of inflections.slice(0, INSIDER_LOOKUPS)) out[r.cik] = (await lookup(r.cik, since))?.toString() ?? null;
        return out;
      });
      inflections = rankInflections(inflections.map((r) => (r.cik in bought ? withInsiderBuying(r, bought[r.cik] == null ? null : toDecimal(bought[r.cik]!)) : r)));
    }

    // Read only for companies about to be opened, once a run for all users.
    const checked = new Map<string, "wrong_industry" | "unreliable_accounts" | null>();
    const checkCompany = async (cik: string) => {
      // SEC gives both in one file. The filings go first: they must be fresh, an industry may be weeks old.
      const filings = await deps.filingsOf?.(cik, addDays(day, -TRUST_WINDOW_DAYS));
      const sic = await deps.industryOf?.(cik);
      if (sic && !prescreenFitsIndustry(sic)) return "wrong_industry";
      return filings && unreliableAccounts(filings, day) ? "unreliable_accounts" : null;
    };
    const leftOut = async (cik: string) => {
      if (!checked.has(cik)) {
        if (checked.size >= COMPANY_LOOKUPS) return null;
        checked.set(cik, await checkCompany(cik));
      }
      return checked.get(cik)!;
    };

    let opened = 0;
    let recorded = 0;
    let wrongIndustry = 0;
    let lateOrWithdrawn = 0;
    for (const userId of users) {
      const r = await ctx.step(userId, async () => {
        const ideas = deps.ideasFor(userId);
        const skip = new Set([...(await deps.followed(userId)), ...(await ideas.pipeline()).map((s) => s.securityId)]);
        const passed = (await deps.passedOver?.(userId, day)) ?? new Set<string>();
        let rec = 0;
        let open = 0;
        let taken = 0;
        let left = 0;
        let unreliable = 0;
        for (const [i, cik] of listed.entries()) {
          if (taken >= DISCOVERY_CANDIDATES) break;
          const company = byCik.get(cik)!;
          const listing = universeListing(company)!;
          const existing = (await deps.securities.findActive(listing.exchangeCode, [listing.ticker])).get(listing.ticker);
          if ((existing && skip.has(existing.id)) || passed.has(`${listing.exchangeCode}:${listing.ticker}`)) continue;
          const why = await leftOut(cik);
          if (why) {
            if (why === "wrong_industry") left += 1;
            else unreliable += 1;
            continue;
          }
          const security = existing ?? (await ensureUniverseSecurity(deps.securities, company, userId, "Discovery pre-screen: name and listing from SEC's company list"));
          if (!security) continue;
          const p = results.get(cik)!;
          const signal = prescreenSignal({
            total: p.result.total!,
            grade: p.result.grade,
            rank: i + 1,
            ranked: listed.length,
            measured: p.measured,
            factors: p.factors,
            period: `CY${year}`,
            periodEnd: p.periodEnd,
            valueLines: prescreenValueLines(p),
            strongest: p.result.strongest,
            weakest: p.result.weakest,
          });
          const out = await ideas.recordSignal(security.id, signal, `prescreen:CY${year}`, day);
          taken += 1;
          if (out.recorded) rec += 1;
          if (out.openedIdea) open += 1;
          skip.add(security.id);
        }
        // Inflection screen: companies turning up, a separate list so change is not crowded out by quality.
        let turning = 0;
        for (const [i, r] of inflections.entries()) {
          if (turning >= inflectionCandidates) break;
          const company = byCik.get(r.cik)!;
          const listing = universeListing(company)!;
          const existing = (await deps.securities.findActive(listing.exchangeCode, [listing.ticker])).get(listing.ticker);
          if ((existing && skip.has(existing.id)) || passed.has(`${listing.exchangeCode}:${listing.ticker}`)) continue;
          const security = existing ?? (await ensureUniverseSecurity(deps.securities, company, userId, "Inflection screen: name and listing from SEC's company list"));
          if (!security) continue;
          const signal = inflectionSignal({
            rank: i + 1,
            ranked: inflections.length,
            passed: r.passed.map((c) => INFLECTION_LABELS[c]),
            measured: r.measured.length,
            lines: r.lines,
            period: r.period,
            periodEnd: r.periodEnd,
          });
          const out = await ideas.recordSignal(security.id, signal, `inflection:CY${year}`, day);
          turning += 1;
          if (out.recorded) rec += 1;
          if (out.openedIdea) open += 1;
        }
        return { rec, open, left, unreliable };
      });
      recorded += r.rec;
      opened += r.open;
      wrongIndustry = Math.max(wrongIndustry, r.left);
      lateOrWithdrawn = Math.max(lateOrWithdrawn, r.unreliable);
    }
    return { day, year, prescreened: ranked.length, listed: listed.length, turning: inflections.length, wrongIndustry, lateOrWithdrawn, recorded, opened };
  };
}
