import { plainDate, type Decimal, type PlainDate } from "@/core/finance";
import { framePeriod, latestCompleteYear, UNIVERSE_CONCEPTS, universeCompanyFigures, type UniverseFigure } from "@/core/research/universe";
import type { IdeasRepository } from "@/core/db/repositories/ideas";
import type { SecurityMasterRepository } from "@/core/db/repositories/securities";
import type { UniverseCompany, UniverseRepository } from "@/core/db/repositories/universe";
import { DISCOVERY_CANDIDATES, PRESCREEN_TEMPLATE, prescreenCompany, rankPrescreens, type PrescreenResult } from "@/core/research/prescreen";
import { prescreenSignal } from "@/core/research/signals";
import { ensureUniverseSecurity, universeListing } from "@/core/research/universe-listing";
import { PermanentJobError, type JobHandler } from "../runner";
import { isFirstSaturday } from "./sync-universe";

export const RANK_UNIVERSE_JOB = "rank-universe";

const SOURCE = "SEC XBRL frames (free), Orion ratio library";

/** Every company's pre-screen from the stored universe figures, best first. */
export function prescreenUniverse(figures: readonly UniverseFigure[], years: readonly number[], asOf: PlainDate): PrescreenResult[] {
  const byCik = new Map<string, UniverseFigure[]>();
  for (const f of figures) byCik.set(f.cik, [...(byCik.get(f.cik) ?? []), f]);
  const results: PrescreenResult[] = [];
  for (const [cik, list] of byCik) {
    const r = prescreenCompany(universeCompanyFigures(cik, list, years), asOf, SOURCE);
    if (r) results.push(r);
  }
  return rankPrescreens(results);
}

const percent = (d: Decimal) => `${d.times(100).toFixed(1)}%`;

function valueLines(r: PrescreenResult): string[] {
  return PRESCREEN_TEMPLATE.pillars.flatMap((p) =>
    p.subFactors.flatMap((f) => {
      const v = r.values[f.key];
      if (!v) return [];
      return [`${f.label} ${f.key === "debt_to_equity" ? `${v.toFixed(2)}x` : percent(v)}`];
    }),
  );
}

/**
 * Monthly discovery (issue #203, intelligence design Phase 1): after the
 * universe sync on the first Saturday of the month, pre-screens every US filer
 * and opens the best companies each user does not already hold, watch or have
 * in the idea pipeline as spotted ideas (signal "discovery_prescreen"), at
 * most DISCOVERY_CANDIDATES a run. A company is signalled once per figures year.
 */
export function rankUniverseHandler(deps: {
  universe: Pick<UniverseRepository, "figures" | "companies">;
  users: () => Promise<string[]>;
  ideasFor: (userId: string) => Pick<IdeasRepository, "recordSignal" | "pipeline">;
  followed: (userId: string) => Promise<Set<string>>;
  securities: Pick<SecurityMasterRepository, "ensure" | "findActive">;
  anyDay?: boolean;
}): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError("rank-universe payload needs a day (YYYY-MM-DD)");
    const day = plainDate(payload.day);
    if (!deps.anyDay && !isFirstSaturday(day)) return { day, skipped: "Runs on the first Saturday of each month, after the universe sync." };

    const year = latestCompleteYear(day);
    const years = [year - 1, year];
    const periods = [...new Set(years.flatMap((y) => UNIVERSE_CONCEPTS.map((c) => framePeriod(c, y))))];
    const [figures, companies] = await Promise.all([deps.universe.figures(periods), deps.universe.companies()]);
    const prescreens = prescreenUniverse(figures, years, day);
    const ranked = prescreens.map((r) => r.cik);
    const results = new Map(prescreens.map((r) => [r.cik, r]));
    const byCik = new Map<string, UniverseCompany>(companies.map((c) => [c.cik, c]));
    // Only listed companies Orion can follow count towards the rank shown.
    const listed = ranked.filter((cik) => {
      const c = byCik.get(cik);
      return c ? universeListing(c) !== null : false;
    });

    let opened = 0;
    let recorded = 0;
    for (const userId of await deps.users()) {
      const r = await ctx.step(userId, async () => {
        const ideas = deps.ideasFor(userId);
        const skip = new Set([...(await deps.followed(userId)), ...(await ideas.pipeline()).map((s) => s.securityId)]);
        let rec = 0;
        let open = 0;
        let taken = 0;
        for (const [i, cik] of listed.entries()) {
          if (taken >= DISCOVERY_CANDIDATES) break;
          const company = byCik.get(cik)!;
          const listing = universeListing(company)!;
          const existing = (await deps.securities.findActive(listing.exchangeCode, [listing.ticker])).get(listing.ticker);
          if (existing && skip.has(existing.id)) continue;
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
            valueLines: valueLines(p),
            strongest: p.result.strongest,
            weakest: p.result.weakest,
          });
          const out = await ideas.recordSignal(security.id, signal, `prescreen:CY${year}`, day);
          taken += 1;
          if (out.recorded) rec += 1;
          if (out.openedIdea) open += 1;
        }
        return { rec, open };
      });
      recorded += r.rec;
      opened += r.open;
    }
    return { day, year, prescreened: ranked.length, listed: listed.length, recorded, opened };
  };
}
